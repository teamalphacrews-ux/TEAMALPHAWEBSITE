'use strict';

// Memory-only quarantine. Never put an attachment on an application disk,
// in a shell command, in a URL or in a log. Only clamd's private Unix socket
// is supported. A configured socket is not itself a successful scan.
const net = require('node:net');
const { MAX_BYTES } = require('./metaAssets');
const SOCKET = '/run/clamav/clamd.ctl';
const MAX_ACTIVE = 4, TIMEOUT_MS = 8000, FRAME = 64 * 1024;
let active = 0;

const failure = (code, status) => Object.assign(new Error('WhatsApp attachment withheld.'),
  { code, status, ambiguous: false });
const unavailable = () => failure('META_MEDIA_UNAVAILABLE', 503);

function mediaScannerConfigured(env, transport, scanMedia) {
  if (env.NODE_ENV !== 'development' || env.STUDIO_META_TEST_RUN === 'true') return false;
  // A synthetic scanner belongs only to the injected Graph fixture. There is
  // no "assume clean" environment setting, HTTP field or automatic fallback.
  if (scanMedia !== undefined) return typeof scanMedia === 'function' &&
    typeof transport === 'function' && transport !== globalThis.fetch && env.STUDIO_META_CLAMD_SOCKET === undefined;
  return env.STUDIO_META_CLAMD_SOCKET === SOCKET;
}

function clamd(bytes, signal) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ path: SOCKET });
    let offset = 0, terminated = false, settled = false;
    let reply = Buffer.alloc(0);
    function finish(verdict) {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', stop);
      socket.destroy();
      if (verdict) resolve(verdict);
      else reject(unavailable());
    }
    const stop = () => finish();
    // Serialize frames via write callbacks. A slow local daemon can never
    // queue the entire file in the application's socket write buffer.
    function writeNext(error) {
      if (settled) return;
      if (error || terminated) return stop();
      const length = Math.min(FRAME, bytes.length - offset);
      const frame = Buffer.alloc(4 + length);
      frame.writeUInt32BE(length, 0);
      bytes.copy(frame, 4, offset, offset + length);
      offset += length;
      terminated = length === 0;
      socket.write(frame, terminated ? err => { if (err) stop(); } : writeNext);
    }
    signal.addEventListener('abort', stop, { once: true });
    socket.on('error', stop);
    socket.once('close', stop);
    socket.once('connect', () => socket.write('zINSTREAM\0', writeNext));
    socket.on('data', chunk => {
      if (!terminated || reply.length + chunk.length > 512) return stop();
      reply = Buffer.concat([reply, chunk]);
    });
    // Single-command connections must end with exactly one NUL-delimited
    // response. Early EOF, extra frames and scan errors are never clean.
    socket.once('end', () => {
      if (!terminated) return stop();
      const result = reply.toString('latin1');
      if (result === 'stream: OK\0') return finish('clean');
      if (/^stream: [\x20-\x7e]+ FOUND\0$/.test(result)) return finish('blocked');
      stop();
    });
  });
}

function createMediaInspector({ env, transport, scanMedia }) {
  const configured = () => mediaScannerConfigured(env, transport, scanMedia);
  if (!configured()) throw failure('META_CONFIGURATION', 503);
  return async bytes => {
    if (!configured() || active >= MAX_ACTIVE || !Buffer.isBuffer(bytes) ||
        !bytes.length || bytes.length > MAX_BYTES) throw unavailable();
    active++;
    const controller = new AbortController();
    let timer, copy, verdict;
    try {
      // An injected scanner receives a separate copy, never the buffer that
      // will be uploaded or released if the scanner returns a clean verdict.
      if (scanMedia) copy = Buffer.from(bytes);
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(unavailable()); }, TIMEOUT_MS);
      });
      verdict = await Promise.race([scanMedia ? scanMedia(copy) : clamd(bytes, controller.signal), deadline]);
      if (!configured() || (copy && !copy.equals(bytes))) throw unavailable();
    } catch {
      // Never propagate socket paths, daemon output or scanner exceptions.
      throw unavailable();
    } finally {
      clearTimeout(timer);
      copy?.fill(0);
      active--;
    }
    if (verdict === 'blocked') throw failure('META_MEDIA_BLOCKED', 422);
    if (verdict !== 'clean') throw unavailable();
    return verdict;
  };
}

module.exports = { createMediaInspector, mediaScannerConfigured };
