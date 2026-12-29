'use strict';

// Temporary HTTPS ingress only. No app server, credentials endpoint, login,
// management API, database URL, or deployment hooks are exposed.
const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const hook = '/api/studio-connect/webhook';
const localPort = 19443;
const limit = 256 * 1024;
const validKey = s => typeof s === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(s);

function loadSettings(contents, now = Date.now()) {
  if (!contents || contents.length > 16384) throw new Error('Invalid secret file');
  const { validUntil, ...config } = JSON.parse(contents);
  const expires = Date.parse(validUntil);
  if (!validKey(config.verifyToken) || typeof validUntil !== 'string' || !validUntil.endsWith('Z') ||
      !(expires > now && expires <= now + 60 * 60 * 1000)) throw new Error('Invalid test window');
  if (Object.keys(config).length === 1) return { expires, key: config.verifyToken };
  const keys = ['appId', 'appSecret', 'portfolioId', 'wabaId', 'phoneNumberId',
    'recipient', 'verifyToken', 'token', 'allowOneTestReply'];
  if (Object.keys(config).length !== keys.length || !keys.every(k => Object.hasOwn(config, k)) ||
      config.allowOneTestReply !== true || config.verifyToken === config.token ||
      config.verifyToken === config.appSecret) throw new Error('Invalid test settings');
  return { expires, key: config.verifyToken, config: { ...config, webhookPort: localPort } };
}

function startRunner(config, ready, done) {
  const runner = spawn('./connect-meta-check', ['--one-test-reply', '/usr/bin/mongod'], {
    cwd: '/app', detached: true, env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/tmp' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let passed = false;
  const close = () => {
    if (runner.pid && runner.exitCode === null && runner.signalCode === null) {
      try { process.kill(-runner.pid, 'SIGTERM'); } catch { /* group already ended */ }
    }
  };
  // Log only phase labels and the public random run reference. Never relay
  // subprocess output, submitted text, ingress queries or provider errors.
  runner.stdin.on('error', close);
  runner.once('error', () => done(false));
  runner.once('close', code => done(passed && code === 0));
  createInterface({ input: runner.stdout }).on('line', line => {
    if (/^StudioXOS test [0-9a-f]{12}$/.test(line)) ready(line.slice(-12));
    if (line.startsWith('PASS — StudioXOS received one signed test message')) passed = true;
  });
  createInterface({ input: runner.stderr }).on('line', line => {
    if (/^INCOMPLETE — (preflight|private test configuration|test sender verification|test webhook and private inbox listeners|signed test inbound|single submission or delivery receipt|database readback)\./.test(line)) {
      console.log('QA stopped at ' + line.split('.')[0].slice(13));
    }
  });
  runner.stdin.end(JSON.stringify(config));
  return close;
}

async function relay(req) {
  const signature = req.headers['x-hub-signature-256'];
  if (!/^sha256=[a-fA-F0-9]{64}$/.test(signature || '')) return 401;
  if (req.headers['content-encoding'] || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] || '')) return 415;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    if ((size += chunk.length) > limit) return 413;
    chunks.push(chunk);
  }
  // Only the privately bound webhook gets the exact bytes for its HMAC check.
  const answer = await fetch('http://127.0.0.1:' + localPort + hook, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
    body: Buffer.concat(chunks),
  });
  await answer.body?.cancel();
  return answer.status;
}

function createIngress({ settings, launch = startRunner, forward = relay, log = console.log, clock = Date.now } = {}) {
  const suffix = randomBytes(10).toString('hex');
  let used = false, accepting = false, stop;
  if (settings) log('QA verification suffix ' + suffix);
  else log('QA dormant. No active private settings.');
  const active = () => settings && clock() < settings.expires;
  const close = () => { used = true; accepting = false; stop?.(); stop = null; settings = null; };
  const expires = settings && setTimeout(close, Math.max(1, settings.expires - clock())).unref();
  const server = createServer({ requestTimeout: 20000, headersTimeout: 10000, maxHeaderSize: 8192 },
    async (req, res) => {
      const send = (code, value = '') => {
        res.writeHead(code, { 'content-type': 'text/plain', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
        res.end(value);
      };
      try {
        if (req.method === 'GET' && req.url === '/healthz') return send(200, 'ok');
        if (req.method === 'GET' && req.url.startsWith(hook + '?')) {
          if (!active() || used) return send(403);
          const query = new URLSearchParams(req.url.slice(hook.length + 1));
          const challenge = query.get('hub.challenge');
          const supplied = Buffer.from(query.get('hub.verify_token') || '');
          const expected = Buffer.from(settings.key + '.' + suffix);
          // Meta can send all three underscore aliases alongside the dotted keys.
          // Reject missing, conflicting, unknown or repeated parameters.
          const names = ['mode', 'challenge', 'verify_token'];
          const canonical = names.every(key => query.getAll('hub.' + key).length === 1);
          const mirrored = query.size === 6 && names.every(key =>
            query.getAll('hub_' + key).length === 1 && query.get('hub_' + key) === query.get('hub.' + key));
          if (!canonical || (query.size !== 3 && !mirrored) || query.get('hub.mode') !== 'subscribe' ||
              !/^\d{1,200}$/.test(challenge || '') || supplied.length !== expected.length ||
              !timingSafeEqual(supplied, expected)) return send(403);
          used = true;
          send(200, challenge);
          log('QA webhook challenge verified.');
          if (!settings.config) return;
          const config = settings.config;
          settings = { expires: settings.expires };
          stop = launch(config, reference => {
            if (!active() || !/^[0-9a-f]{12}$/.test(reference)) return;
            accepting = true;
            log('QA ready for inbound. Run reference ' + reference);
          }, passed => {
            accepting = false;
            stop = null;
            settings = null;
            log(passed ? 'QA passed. Matching delivery and database readback confirmed.' :
              'QA incomplete. No retry. Review the test account before another attempt.');
          });
          return;
        }
        if (req.method !== 'POST' || req.url !== hook) return send(404);
        if (!active() || !accepting) return send(403);
        return send(await forward(req));
      } catch {
        if (!res.headersSent) send(503);
        else close();
      }
    });
  server.maxConnections = 24;
  server.on('close', () => { clearTimeout(expires); close(); });
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 10000);
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === localPort) process.exit(1);
  let settings;
  try { settings = loadSettings(readFileSync('/etc/secrets/sx-qa.json', 'utf8')); }
  catch { /* Missing, expired or invalid settings never start a test. */ }
  const server = createIngress({ settings });
  settings = null;
  server.listen(port, '0.0.0.0');
  const stop = () => { server.close(); server.closeAllConnections(); };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

module.exports = { loadSettings, createIngress, relay };
