const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { webcrypto } = require('node:crypto');

const source = readFileSync(join(__dirname, '../app/src/main/assets/workspace.js'), 'utf8');
const origin = 'https://studioxos.com';
const sample = { userId: '0123456789abcdef01234567', workspaceKey: 'legacy' };

function harness({ host = origin, nested = false, nonce = webcrypto.randomUUID() } = {}) {
  const callbacks = new Map(), timers = new Map();
  const sent = [], alerts = [], events = [], attributes = {};
  const document = {
    addEventListener: (key, callback) => callbacks.set(key, callback),
    documentElement: { setAttribute: (key, value) => { attributes[key] = value; } },
  };
  const window = {
    addEventListener: document.addEventListener,
    removeEventListener: key => callbacks.delete(key),
    dispatchEvent: event => events.push(event.type),
    alert: message => alerts.push(message),
  };
  window.top = nested ? {} : window;
  const navigator = { userActivation: { isActive: true } };
  class FileReader {
    async readAsDataURL(blob) {
      this.result = 'data:;base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64');
      this.onload();
      this.onloadend();
    }
    abort() { this.onabort(); this.onloadend(); }
  }
  const context = {
    window, document, navigator, location: new URL(host + '/admin'), FileReader, crypto: webcrypto,
    Blob, Event, DOMException, AbortController, URL, URLSearchParams,
    setTimeout: (fn, ms) => { timers.set(fn, ms); return fn; },
    clearTimeout: fn => timers.delete(fn),
    fetch: async () => { throw new Error('Network access is not allowed.'); },
  };
  const initialized = runInNewContext(source.replace('__STUDIO_NONCE__', nonce), context);
  const port = {
    close() { this.closed = true; },
    postMessage(data) {
      assert.equal(typeof data, 'string');
      const message = JSON.parse(data);
      assert.equal(typeof message.requestId, 'string');
      assert.ok(!sent.some(item => item.requestId === message.requestId));
      sent.push(message);
      this.respond?.(message);
    },
  };
  const reply = ({ requestId }, result = true, error) =>
    port.onmessage({ data: JSON.stringify(error ? { requestId, error } : { requestId, result }) });
  const handshake = options => callbacks.get('message')?.({
    source: null, isTrusted: true, data: nonce, ports: [port], stopImmediatePropagation() {}, ...options,
  });
  const click = (url, { download, trusted = true } = {}) => {
    const link = Object.assign(new URL(url, origin), {
      download, target: '_blank', hasAttribute: name => name === 'download' && download != null,
    });
    const event = {
      target: { closest: () => link }, isTrusted: trusted, preventDefault() { this.defaultPrevented = true; },
    };
    callbacks.get('click')(event);
    return !!event.defaultPrevented;
  };
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const connect = () => {
    handshake();
    port.respond = message => reply(message);
    return window.StudioOSNative;
  };
  return {
    initialized, window, navigator, handshake, context, timers, attributes, events, callbacks,
    port, sent, reply, connect, click, alerts, tick, types: () => sent.map(m => m.type),
  };
}

test('only a top-level, trusted, one-port Android handshake can install the bridge', () => {
  for (const options of [{ nested: true }, { host: 'https://studioxos.com.example' },
    { host: 'http://studioxos.com' }, { nonce: '__STUDIO_NONCE__' }]) {
    assert.equal(harness(options).initialized, false);
  }
  const h = harness();
  assert.equal(h.initialized, true);
  for (const patch of [{ source: h.window }, { source: {} }, { ports: [] },
    { ports: [h.port, h.port] }, { data: 'wrong' }, { isTrusted: false }]) {
    h.handshake(patch);
    assert.equal(h.window.StudioOSNative, undefined);
  }
  const native = h.connect();
  h.handshake();
  assert.ok(native.available && Object.isFrozen(native));
  assert.equal(h.attributes['data-studio-native'], 'android');
  assert.deepEqual(h.events, ['studio-native:device-change']);
  assert.equal(h.timers.size, 0);
  const expired = harness();
  for (const fn of expired.timers.keys()) fn();
  expired.handshake();
  assert.equal(expired.window.StudioOSNative, undefined);
});

test('responses use the bound port and match request IDs, including errors, timeout and page teardown', async () => {
  const h = harness();
  h.handshake();
  const native = h.window.StudioOSNative;
  const one = native.deviceStatus(), two = native.openSystemSettings();
  h.port.onmessage({ data: 'invalid' });
  h.reply({ requestId: 'unknown' });
  h.reply(h.sent[1], true);
  h.reply(h.sent[0], { canAuthenticate: true });
  assert.equal((await one).canAuthenticate, true);
  assert.equal(await two, true);
  const lock = native.setPrivacyLock(true);
  assert.equal(h.sent.at(-1).enabled, true);
  h.reply(h.sent.at(-1), null, 'Set a passcode');
  await assert.rejects(lock, /passcode/);
  await assert.rejects(native.setPrivacyLock('true'), /privacy/);
  await assert.rejects(native.requestNotifications(), /unavailable/);
  const timeout = native.deviceStatus();
  for (const fn of h.timers.keys()) fn();
  await assert.rejects(timeout, /too long/);
  h.reply(h.sent.at(-1)); // A late reply must not resolve the next request.
  const pending = native.deviceStatus();
  h.callbacks.get('pagehide')();
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(native.deviceStatus(), { name: 'AbortError' });
  assert.ok(h.port.closed);
  assert.equal(h.timers.size, 0);
});

test('exports exact ordered 192 KiB chunks, allows empty documents and enforces 50 MiB', async () => {
  const h = harness(), native = h.connect();
  const input = Buffer.alloc(192 * 1024 * 2 + 31, 211);
  input[0] = 4; input[input.length - 1] = 13;
  await native.saveFile(new Blob([input], { type: 'application/pdf' }), 'Demo.pdf');
  assert.deepEqual(h.types(), ['documentStart', 'documentChunk', 'documentChunk', 'documentChunk', 'documentEnd']);
  const first = h.sent[0];
  assert.equal(first.filename, 'Demo.pdf');
  assert.equal(first.size, input.length);
  assert.equal(first.mime, 'application/pdf');
  assert.ok(h.sent.every(message => message.id === first.id));
  const parts = h.sent.slice(1, -1);
  assert.deepEqual(parts.map(item => item.index), [0, 1, 2]);
  assert.deepEqual(Buffer.concat(parts.map(item => Buffer.from(item.data, 'base64'))), input);
  await native.saveFile(new Blob([]));
  assert.deepEqual(h.types().slice(-2), ['documentStart', 'documentEnd']);
  class Oversize extends Blob { get size() { return 50 * 1024 * 1024 + 1; } }
  await assert.rejects(native.saveFile(new Oversize()), /50 MB/);
  assert.equal(h.timers.size, 0);
});

test('changes in studio, timeout or failed writes abort pending documents without sending the rest', async () => {
  for (const reason of ['workspace', 'timeout', 'write']) {
    const h = harness(), native = h.connect();
    await assert.rejects(native.setWorkspaceContext({ ...sample, userId: 'bad' }), /signed-in/);
    await native.setWorkspaceContext(sample);
    h.port.respond = message => {
      if (message.type !== 'documentChunk') h.reply(message);
      else if (reason === 'write') h.reply(message, null, 'Storage full');
    };
    const rejected = assert.rejects(native.saveFile(new Blob(['demo'])),
      reason === 'workspace' ? { name: 'AbortError' } : /Storage full|too long/);
    await h.tick();
    if (reason === 'workspace') await native.setWorkspaceContext({ ...sample, workspaceKey: sample.userId });
    if (reason === 'timeout') for (const fn of h.timers.keys()) fn();
    await rejected;
    assert.ok(h.types().includes('documentAbort'));
    assert.ok(!h.types().includes('documentEnd'));
    assert.equal(h.types().includes('contextChanged'), reason === 'workspace');
    assert.equal(h.timers.size, 0);
  }
});

test('only owned blob downloads are imported and sign-out cancels an outstanding fetch', async () => {
  const h = harness(), native = h.connect();
  let fetches = 0;
  h.context.fetch = async () => {
    fetches++;
    return { ok: true, blob: async () => new Blob(['sample']) };
  };
  h.click('blob:https://unrelated.example/id', { download: 'foreign' });
  await h.tick();
  assert.equal(fetches, 0);
  assert.ok(h.click('blob:' + origin + '/id', { download: 'file.txt', trusted: false }));
  await h.tick();
  assert.equal(h.sent[0].filename, 'file.txt');
  h.click('blob:' + origin + '/other', { download: 'other.txt' });
  native.contextChanged();
  await h.tick();
  assert.deepEqual(h.types(), ['documentStart', 'documentChunk', 'documentEnd', 'contextChanged']);
});

test('share, print and external links require deliberate taps and reject unsafe URL payloads', async () => {
  const h = harness(); h.connect();
  const { canShare, share, userActivation } = h.navigator;
  for (const value of [{}, { text: 'a'.repeat(10001) }, { title: 'demo', files: [{}] },
    { url: 'javascript:void(0)' }, { url: 'https://user:pw@example.com' }, { url: '/admin?token=value' }]) {
    assert.equal(canShare(value), false);
    await assert.rejects(share(value));
  }
  userActivation.isActive = false;
  await assert.rejects(share({ text: 'demo' }), { name: 'NotAllowedError' });
  h.window.print();
  h.click('https://example.com');
  userActivation.isActive = true;
  h.click('https://example.com', { trusted: false });
  h.click('https://example.com/#access_token=private');
  assert.equal(h.sent.length, 0);
  assert.ok(canShare({ url: '/quote/sample' }));
  await share({ title: 'Sample', url: '/quote/sample' });
  h.window.print();
  assert.ok(h.click('https://example.com/gallery'));
  assert.deepEqual(h.types(), ['share', 'print', 'open']);
  assert.equal(h.sent[0].url, origin + '/quote/sample');
  assert.equal(h.sent[2].url, 'https://example.com/gallery');
});

test('a real MessageChannel transfers the export and accepts replies only over its bound port', async t => {
  const { MessageChannel } = require('node:worker_threads');
  const { port1, port2 } = new MessageChannel();
  t.after(() => { port1.close(); port2.close(); });
  const h = harness();
  h.handshake({ ports: [port1] });
  const messages = [];
  port2.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    messages.push(message);
    port2.postMessage(JSON.stringify({ requestId: message.requestId, result: true }));
  };
  await h.window.StudioOSNative.saveFile(new Blob(['Sample album']), 'sample.txt');
  assert.deepEqual(messages.map(m => m.type), ['documentStart', 'documentChunk', 'documentEnd']);
  assert.equal(Buffer.from(messages[1].data, 'base64').toString(), 'Sample album');
  assert.equal(h.timers.size, 0);
});
