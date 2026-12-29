'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { Duplex } = require('node:stream');
const { MAX_BYTES, graphAssets } = require('../services/metaAssets');
const { mediaScannerConfigured, createMediaInspector } = require('../services/metaMediaScan');
const local = { NODE_ENV: 'development', STUDIO_META_CLAMD_SOCKET: '/run/clamav/clamd.ctl' };
const unconfigured = { NODE_ENV: 'development' };
const unavailable = { code: 'META_MEDIA_UNAVAILABLE', status: 503, ambiguous: false };
const blocked = { code: 'META_MEDIA_BLOCKED', status: 422, ambiguous: false };
const inspect = () => createMediaInspector({ env: local });

test('attachment scan failures withhold downloads and stop sends before Graph even on replay', async () => {
  const { fixture, a, hex } = require('./metaWorkflowHarness');
  const { assetFixture } = require('./metaAssetFixture');
  for (const [verdict, code] of [['blocked', 422], ['unavailable', 503]]) {
    const h = fixture(), f = assetFixture(h);
    await h.connect();
    await f.incoming();
    const [thread] = (await h.call('/inbox')).body.threads;
    const prefix = '/threads/' + thread.id;
    const download = prefix + '/media/' + thread.messages[0].id;
    const data = f.png.toString('base64');
    const body = { version: thread.version, requestId: hex(16), attachment: {
      data, filename: 'proof.png', mime: 'image/png',
    } };
    let scans = 0;
    h.changes.scanMedia = async bytes => {
      assert.deepEqual(bytes, f.png);
      scans++;
      if (verdict === 'unavailable') throw new Error('sensitive scanner trace');
      return verdict;
    };
    const response = await h.call(download, undefined, 2);
    assert.equal(response.status, code);
    assert.deepEqual(Object.keys(response.body), ['message']);
    assert.doesNotMatch(response.body.message, /sensitive|lookaside|987654/);
    const send = () => h.call(prefix + '/send', body);
    assert.equal((await send()).body.status, 'failed');
    h.changes.scanMedia = async () => 'clean';
    const duplicate = await send();
    assert.equal(duplicate.body.status, 'failed');
    assert.equal(duplicate.body.duplicate, true);
    assert.equal(scans, 2);
    assert.deepEqual([f.uploads, f.sent], [[], []]);
    assert.ok(!JSON.stringify(h.stores[a._id]).includes(data));
    assert.equal((await h.call(download)).body.data, data);
    // A mixed real/fixture scanner configuration is disabled before retrieval.
    h.env.STUDIO_META_CLAMD_SOCKET = local.STUDIO_META_CLAMD_SOCKET;
    assert.equal((await h.call('/connection')).body.canMedia, false);
    assert.equal((await h.call(download)).status, 403);
    assert.equal(f.lookups.length, 2);
  }
});

// Use an in-memory duplex in place of the local socket. Neither the test
// process nor the CI worker starts a daemon, opens a port or handles real data.
function daemon(t, reply) {
  const sessions = [];
  t.mock.method(net, 'createConnection', options => {
    assert.deepEqual(options, { path: '/run/clamav/clamd.ctl' });
    const frames = [];
    const socket = new Duplex({
      read() {},
      write(chunk, _, done) {
        frames.push(Buffer.from(chunk));
        if (frames.length > 1 && chunk.length === 4) reply(this);
        done();
      },
    });
    sessions.push({ frames, socket });
    queueMicrotask(() => socket.emit('connect'));
    return socket;
  });
  return sessions;
}

test('media has no disabled-scanner fallback, network endpoint or synthetic direct transport', () => {
  const clean = async () => 'clean', fixture = async () => {};
  assert.equal(mediaScannerConfigured(local), true);
  assert.equal(mediaScannerConfigured(unconfigured, fixture, clean), true);
  for (const env of [unconfigured, { ...local, STUDIO_META_TEST_RUN: 'true' }, { ...local, NODE_ENV: 'production' },
    ...['', 'on', 'http://127.0.0.1/', '/tmp/socket', '/run/clamav/../file', true].map(value =>
      ({ ...local, STUDIO_META_CLAMD_SOCKET: value }))]) {
    assert.equal(mediaScannerConfigured(env), false);
    assert.throws(() => createMediaInspector({ env }), { code: 'META_CONFIGURATION' });
  }
  for (const transport of [undefined, null, globalThis.fetch]) {
    assert.equal(mediaScannerConfigured(unconfigured, transport, clean), false);
  }
  assert.equal(mediaScannerConfigured(local, fixture, clean), false);
});

test('clamd streams bounded frames only to the pinned Unix socket and accepts a fragmented clean reply', async t => {
  const sessions = daemon(t, socket => {
    socket.push('stream: ');
    socket.push('OK\0');
    socket.push(null);
  });
  const bytes = Buffer.alloc(MAX_BYTES - 13, 17);
  assert.equal(await inspect()(bytes), 'clean');
  assert.equal(sessions.length, 1);
  const { frames, socket } = sessions[0];
  assert.equal(socket.destroyed, true);
  assert.equal(frames.shift().toString(), 'zINSTREAM\0');
  assert.deepEqual(frames.pop(), Buffer.alloc(4));
  const chunks = frames.map(frame => {
    const size = frame.readUInt32BE(0);
    assert.ok(size > 0 && size <= 65536);
    assert.equal(frame.length, size + 4);
    return frame.subarray(4);
  });
  assert.deepEqual(Buffer.concat(chunks), bytes);
});

test('clamd detections, incomplete, mixed and excessive replies are withheld with fixed errors', async t => {
  let messages;
  const sessions = daemon(t, socket => {
    for (const part of messages) socket.push(part);
    socket.push(null);
  });
  const scan = inspect();
  for (const response of [
    [], ['stream: OK'], ['stream: OK\n'], ['stream: OK\0', 'stream: Other FOUND\0'],
    ['stream: OK\0', 'extra'], ['stream: \0'], ['INSTREAM size limit exceeded. ERROR\0'],
    ['stream: ' + 'x'.repeat(513) + ' FOUND\0'], ['stream: sensitive daemon trace ERROR\0'],
  ]) {
    messages = response;
    await assert.rejects(scan(Buffer.from('test')), unavailable);
  }
  messages = ['stream: Example.', 'Detection FOUND\0'];
  await assert.rejects(scan(Buffer.from('test')), error =>
    error.code === blocked.code && error.status === blocked.status && error.ambiguous === false &&
    !/Detection|sensitive|clamd\.ctl/.test(error.stack));
  assert.ok(sessions.every(s => s.socket.destroyed));
});

test('clamd rejects a premature clean response, errors, and connection loss', async t => {
  let event;
  const sessions = [];
  t.mock.method(net, 'createConnection', () => {
    const socket = new Duplex({ read() {}, write(_chunk, _encoding, done) { done(); } });
    sessions.push(socket);
    queueMicrotask(() => {
      if (event === 'early') socket.emit('data', Buffer.from('stream: OK\0'));
      if (event === 'error') socket.destroy(new Error('sensitive socket path'));
      if (event === 'close') socket.destroy();
    });
    return socket;
  });
  for (event of ['early', 'error', 'close']) {
    await assert.rejects(inspect()(Buffer.from('test')), unavailable);
  }
  assert.ok(sessions.every(socket => socket.destroyed));
});

test('clamd saturation, invalid sizes and absolute timeouts never leave waiting sockets', async t => {
  const sessions = daemon(t, () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const scan = inspect();
  for (const bytes of [null, 'data', Buffer.alloc(0), Buffer.alloc(MAX_BYTES + 1)]) {
    await assert.rejects(scan(bytes), unavailable);
  }
  assert.equal(sessions.length, 0);
  const pending = Array.from({ length: 4 }, () => assert.rejects(scan(Buffer.from('test')), unavailable));
  await assert.rejects(scan(Buffer.from('test')), unavailable);
  assert.equal(sessions.length, 4);
  t.mock.timers.tick(8000);
  await Promise.all(pending);
  assert.ok(sessions.every(session => session.socket.destroyed));
});

test('a scanner can neither modify the attachment nor retain its inspection buffer', async () => {
  const bytes = Buffer.from('immutable');
  let scratch;
  const check = createMediaInspector({ env: unconfigured, transport: async () => {},
    scanMedia: async data => { scratch = data; data[0] = 42; return 'clean'; } });
  await assert.rejects(check(bytes), unavailable);
  assert.equal(bytes.toString(), 'immutable');
  assert.deepEqual(scratch, Buffer.alloc(bytes.length));
});

test('the lower-level Graph adapter cannot release or upload media without an explicit verdict', async () => {
  let requests = 0;
  const graph = graphAssets({ request() { requests++; }, send() { requests++; } });
  const input = { to: '12025550100', type: 'document',
    file: { mime: 'application/pdf', filename: 'quote.pdf', bytes: Buffer.from('%PDF-1.4') } };
  for (const scan of [undefined, async () => undefined, async () => false]) {
    await assert.rejects(graph.dispatch({}, 'synthetic', input, async () => {}, scan), { code: 'META_UNAVAILABLE' });
  }
  await assert.rejects(graph.download({}, 'synthetic', '123456', async () => {}), { code: 'META_UNAVAILABLE' });
  assert.equal(requests, 0);
});
