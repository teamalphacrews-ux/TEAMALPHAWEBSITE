'use strict';

// Temporary HTTPS ingress only. No app server, credentials endpoint, login,
// management API, database URL, or deployment hooks are exposed.
const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const { randomBytes, timingSafeEqual, createHmac } = require('node:crypto');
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
  if (typeof validUntil !== 'string' || !validUntil.endsWith('Z') ||
      !(expires > now && expires <= now + 60 * 60 * 1000)) throw new Error('Invalid test window');
  if (config.sampleOnly === true && Object.keys(config).length === 2 &&
      typeof config.appSecret === 'string' && /^[a-f0-9]{32}$/i.test(config.appSecret)) {
    return { expires, sampleKey: config.appSecret };
  }
  if (!validKey(config.verifyToken)) throw new Error('Missing verification key');
  if (Object.keys(config).length === 1) return { expires, key: config.verifyToken };
  const consent = config.allowTestMediaAndTemplate === true ? 'allowTestMediaAndTemplate' : 'allowOneTestReply';
  const keys = ['appId', 'appSecret', 'portfolioId', 'wabaId', 'phoneNumberId',
    'recipient', 'verifyToken', 'token', consent];
  const proof = Object.hasOwn(config, 'confirmDashboardTest') && config.confirmDashboardTest === true;
  if (Object.keys(config).length !== keys.length + (proof ? 1 : 0) ||
      !keys.every(k => Object.hasOwn(config, k)) ||
      config[consent] !== true || config.verifyToken === config.token ||
      config.verifyToken === config.appSecret) throw new Error('Invalid test settings');
  return { expires, key: config.verifyToken, config: { ...config, webhookPort: localPort } };
}

function startRunner(config, ready, done) {
  const pair = config.allowTestMediaAndTemplate === true;
  const runner = spawn('./connect-meta-check', [pair ? '--test-media-template' : '--one-test-reply', '/usr/bin/mongod'], {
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
    if (pair && /^QA (image|template) (submitting|accepted|delivered)$/.test(line)) console.log(line);
    if (pair ? line === 'PASS — verified image and template in disposable MongoDB.' :
      line.startsWith('PASS — StudioXOS received one signed test message')) passed = true;
  });
  createInterface({ input: runner.stderr }).on('line', line => {
    if (/^QA sender check META_(REVOKED|OWNERSHIP|CONFIGURATION|RESTRICTED|INELIGIBLE|THROTTLED|UNAVAILABLE)$/.test(line)) {
      console.log(line);
    }
    if (/^INCOMPLETE — (preflight|private test configuration|test sender verification|test webhook and private inbox listeners|signed test inbound|single submission or delivery receipt|database readback)\./.test(line)) {
      console.log('QA stopped at ' + line.split('.')[0].slice(13));
    }
  });
  runner.stdin.end(JSON.stringify(config));
  return close;
}

function saveDashboardSample(sample, done) {
  const child = spawn(process.execPath, ['backend/scripts/metaDashboardSample.cjs'], {
    cwd: '/app', detached: true, stdio: ['pipe', 'ignore', 'ignore'],
    env: { NODE_ENV: 'test', HOME: '/tmp', TMPDIR: '/tmp', PATH: '/usr/local/bin:/usr/bin:/bin',
      STUDIO_META_TEST_REPLICA: 'true', STUDIO_AUDIT_MONGOD: '/usr/bin/mongod' },
  });
  const close = () => {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already stopped */ }
    }
  };
  const deadline = setTimeout(close, 90000).unref();
  child.stdin.on('error', close);
  child.on('error', close);
  child.once('close', code => { clearTimeout(deadline); done(code === 0); });
  child.stdin.end(JSON.stringify(sample));
  return close;
}

function dashboardSample(bytes, signature, secret) {
  const mac = createHmac('sha256', secret).update(bytes).digest();
  if (!timingSafeEqual(mac, Buffer.from(signature.slice(7), 'hex'))) return 401;
  let payload;
  try { payload = JSON.parse(bytes.toString('utf8')); } catch { return 400; }
  if (payload?.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry) ||
      payload.entry.length !== 1 || !Array.isArray(payload.entry[0]?.changes) ||
      payload.entry[0].changes.length !== 1) return 422;
  const change = payload.entry[0].changes[0];
  const v = change?.value;
  const message = v?.messages?.[0];
  if (change?.field !== 'messages' || v?.messaging_product !== 'whatsapp' || v.statuses ||
      !Array.isArray(v.messages) || v.messages.length !== 1 || message?.id !== 'ABGGFlA5Fpa' ||
      message.type !== 'text' || message.text?.body !== 'this is a text message' ||
      !/^[1-9][0-9]{8,10}$/.test(message.timestamp)) return 422;
  return { id: message.id, timestamp: String(message.timestamp), body: message.text.body };
}

async function relay(req, sampleKey) {
  const signature = req.headers['x-hub-signature-256'];
  if (!/^sha256=[a-fA-F0-9]{64}$/.test(signature || '')) return 401;
  if (req.headers['content-encoding'] || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] || '')) return 415;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    if ((size += chunk.length) > limit) return 413;
    chunks.push(chunk);
  }
  if (sampleKey) return dashboardSample(Buffer.concat(chunks), signature, sampleKey);
  // Only the privately bound webhook gets the exact bytes for its HMAC check.
  const answer = await fetch('http://127.0.0.1:' + localPort + hook, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
    body: Buffer.concat(chunks),
  });
  await answer.body?.cancel();
  return answer.status;
}

function createIngress({ settings, launch = startRunner, forward = relay, save = saveDashboardSample, log = console.log, clock = Date.now } = {}) {
  const suffix = randomBytes(10).toString('hex');
  let used = false, accepting = false, stop;
  if (settings?.sampleKey) log('QA ready for one signed dashboard fixture. Phone route disabled.');
  else if (settings) log('QA verification suffix ' + suffix);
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
          if (!active() || used || !settings.key) return send(403);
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
            if (passed && config.allowTestMediaAndTemplate === true) {
              log('QA pair passed. Image and template delivery and database readback confirmed.');
            } else log(passed ? 'QA passed. Matching delivery and database readback confirmed.' :
              'QA incomplete. No retry. Review the test account before another attempt.');
          });
          return;
        }
        if (req.method !== 'POST' || req.url !== hook) return send(404);
        if (active() && settings.sampleKey && !used) {
          const sample = await relay(req, settings.sampleKey);
          if (typeof sample === 'number') return send(sample);
          if (!active() || used) return send(403);
          used = true;
          settings = null;
          log('QA sample signature and fixture matched.');
          stop = save(sample, passed => {
            stop = null;
            log(passed ? 'QA dashboard sample stored and read in StudioXOS. Disposable MongoDB closed.' :
              'QA dashboard sample incomplete. Review database startup and cleanup.');
          });
          return send(200);
        }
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
