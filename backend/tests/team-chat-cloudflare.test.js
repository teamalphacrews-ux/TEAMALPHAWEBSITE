const assert = require('node:assert/strict');
const test = require('node:test');
const { cloudflareIceServers } = require('../services/teamChatCloudflare');

const id = '0123456789abcdef0123456789abcdef';
const token = 'k1-test-only-secret';
const udp = 'turn:turn.cloudflare.com:3478?transport=udp';
const tls = 'turns:turn.cloudflare.com:443?transport=tcp';
const stun = 'stun:stun.cloudflare.com:3478';
const unavailable = { message: 'TURN credentials unavailable.' };
const reply = iceServers => ({ ok: true, status: 201, json: async () => ({ iceServers }) });
const valid = name => reply([{ urls: [udp, tls], username: name, credential: 'ephemeral-password' }]);

test.beforeEach(t => {
  const previous = process.env;
  process.env = { TEAM_CHAT_TURN_KEY_ID: id, TEAM_CHAT_TURN_API_TOKEN: token };
  t.after(() => { process.env = previous; });
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected fetch'); });
});

test('unconfigured Cloudflare allows fallback, partial or unsafe configuration never makes a request', async () => {
  delete process.env.TEAM_CHAT_TURN_KEY_ID;
  await assert.rejects(cloudflareIceServers({}), unavailable);
  delete process.env.TEAM_CHAT_TURN_API_TOKEN;
  assert.equal(await cloudflareIceServers({}), null);
  process.env.TEAM_CHAT_TURN_KEY_ID = id;
  await assert.rejects(cloudflareIceServers({}), unavailable);
  process.env.TEAM_CHAT_TURN_API_TOKEN = token;
  for (const key of ['../escape', 'host/path', 'id?query', 'id#fragment', ' ']) {
    process.env.TEAM_CHAT_TURN_KEY_ID = key;
    await assert.rejects(cloudflareIceServers({}), unavailable);
  }
  process.env.TEAM_CHAT_TURN_KEY_ID = id;
  process.env.TEAM_CHAT_TURN_API_TOKEN = 'bad\r\nheader';
  await assert.rejects(cloudflareIceServers({}), unavailable);
  assert.equal(fetch.mock.callCount(), 0);
});

test('only the TURN key authenticates the fixed endpoint, and only approved ICE fields reach the browser', async t => {
  const abort = t.mock.method(AbortSignal, 'timeout', () => new AbortController().signal);
  const tcp = 'turn:turn.cloudflare.com:3478?transport=tcp';
  const alternate = 'turn:turn.cloudflare.com:443?transport=udp';
  fetch.mock.mockImplementation(async () => reply([
    { urls: [stun, 'stun:stun.cloudflare.com:53'], credential: token },
    { urls: [udp, tls, tcp, alternate, 'turn:turn.cloudflare.com:53?transport=udp',
      'turns:turn.cloudflare.com.example.test:443?transport=tcp', tls + '&key=' + token],
      username: 'temporary', credential: 'temporary-pass', secret: token },
  ]));
  const result = await cloudflareIceServers({ key: 'seat', session: 'private' });
  assert.deepEqual(result, [{ urls: [stun] }, { urls: [udp, tls, tcp, alternate], username: 'temporary', credential: 'temporary-pass' }]);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'https://rtc.live.cloudflare.com/v1/turn/keys/' + id + '/credentials/generate-ice-servers');
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers.Authorization, 'Bearer ' + token);
  assert.equal(options.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(options.body), { ttl: 21600 });
  assert.ok(options.signal instanceof AbortSignal);
  assert.deepEqual(abort.mock.calls[0].arguments, [3000]);
});

test('requests coalesce only for the same seat and refresh before expiry', async t => {
  let now = 1000000;
  t.mock.method(Date, 'now', () => now);
  let sequence = 0;
  fetch.mock.mockImplementation(async () => valid('temporary-' + ++sequence));
  const seat = { key: 'one' };
  const [a, b] = await Promise.all([cloudflareIceServers(seat), cloudflareIceServers(seat)]);
  assert.deepEqual(a, b);
  assert.equal(sequence, 1);
  const c = await cloudflareIceServers({ ...seat });
  assert.notEqual(a[0].username, c[0].username);
  now += 21299999;
  assert.deepEqual(await cloudflareIceServers(seat), a);
  now++;
  const d = await cloudflareIceServers(seat);
  assert.notEqual(a[0].username, d[0].username);
  assert.equal(sequence, 3);
});

test('network errors, redirects, aborts, missing routes and provider secrets never escape or poison later retries', async () => {
  const seat = {};
  const incomplete = urls => reply([{ urls, username: 'user', credential: 'temporary-pass' }]);
  for (const attempt of [
    async () => { throw new Error(token); },
    async () => { throw new DOMException(token, 'TimeoutError'); },
    async () => ({ ok: false, status: 403, statusText: token }),
    async () => ({ ...valid('test'), redirected: true }),
    async () => ({ ok: true, json: async () => { throw new SyntaxError(token); } }),
    async () => reply(null), async () => incomplete([udp]), async () => incomplete([tls]),
    async () => reply([{ urls: [udp, tls], username: 'user' }]),
    async () => reply([{ urls: [udp, tls], username: 'user', credential: token }]),
    async () => valid(id),
  ]) {
    fetch.mock.mockImplementation(attempt);
    await assert.rejects(cloudflareIceServers(seat), error =>
      error.message === unavailable.message && !error.cause && !error.stack.includes(token));
  }
  fetch.mock.mockImplementation(async () => valid('recovered'));
  assert.equal((await cloudflareIceServers(seat))[0].username, 'recovered');
});

const { Read, Channel } = require('../models/TeamChat');
const { runInWorkspace } = require('../saas/tenantContext');
const { signal, state, group } = require('../services/teamChatCall');
const members = new Map(['One', 'Two', 'Three'].map((name, i) => {
  const id = String(i + 1).repeat(24);
  return [id, { id, name }];
}));
const [host, guest, third] = [...members.keys()].map(me => ({ me, members, sessionId: 'session_' + me }));
const smaller = new Map([...members].slice(0, 2));
const room = 'general';
const groupStart = { action: 'start', room, kind: 'video' };
const groupJoin = id => ({ action: 'join', room, id });
const ring = { action: 'ring', room: 'dm_' + guest.me, kind: 'voice' };
const beat = id => ({ action: 'heartbeat', id });
function calls(t, key, run) {
  for (const model of [Read, Channel]) {
    t.mock.method(model, 'findById', () => ({ select() { return this; }, lean: async () => null }));
  }
  return runInWorkspace({ _id: key.repeat(24), databaseName: 'studio_' + key.repeat(24) }, run);
}
function pendingRelay() {
  let begin, finish;
  const requested = new Promise(resolve => { begin = resolve; });
  const pending = new Promise(resolve => { finish = resolve; });
  fetch.mock.mockImplementationOnce(() => { begin(); return pending; });
  return { requested, finish: () => finish(valid('temporary')) };
}

test('only the two accepted direct sessions receive their own temporary credentials', t => calls(t, 'a', async () => {
  let count = 0;
  fetch.mock.mockImplementation(async () => valid('user-' + ++count));
  const { id } = await signal(host, ring);
  assert.equal((await signal(host, beat(id))).iceServers, undefined);
  await signal(guest, { action: 'accept', id });
  await assert.rejects(signal({ ...host, sessionId: 'elsewhere' }, beat(id)), { status: 409 });
  assert.equal(count, 0);
  const [a, b] = await Promise.all([signal(host, beat(id)), signal(guest, beat(id))]);
  assert.notEqual(a.iceServers[0].username, b.iceServers[0].username);
  assert.deepEqual((await signal(host, beat(id))).iceServers, a.iceServers);
  assert.equal(count, 2);
  assert.equal(state(guest).iceServers, undefined);
  await signal(host, { action: 'end', id });
}));

test('a delayed provider cannot deliver to an ended call or cancel a replacement call', t => calls(t, 'b', async () => {
  const old = { ...host, members: smaller };
  const { id } = await signal(old, ring);
  await signal(guest, { action: 'accept', id });
  const relay = pendingRelay();
  const late = signal(old, beat(id));
  await relay.requested;
  await signal(guest, { action: 'end', id });
  const next = await signal(host, { ...ring, room: 'dm_' + third.me });
  relay.finish();
  assert.deepEqual(await late, { id: null });
  assert.equal(state(host).id, next.id);
  await signal(host, { action: 'end', id: next.id });
}));

test('a removed group seat cannot receive delayed credentials or displace a fresh join', t => calls(t, 'c', async () => {
  fetch.mock.mockImplementation(async () => valid('fresh'));
  const { id } = await group.signal(host, groupStart);
  const relay = pendingRelay();
  const late = group.signal(guest, groupJoin(id));
  await relay.requested;
  group.removeMembers(host, room, [guest.me]);
  const joined = await group.signal(guest, groupJoin(id));
  relay.finish();
  await assert.rejects(late, { status: 409 });
  assert.equal(joined.iceServers[0].username, 'fresh');
  assert.equal(group.state(host, room).count, 2);
  assert.equal(group.state(host, room).iceServers, undefined);
  group.removeMembers(host, room, [host.me, guest.me]);
}));

test('a new directory entry during relay setup is resolved on the next authorized heartbeat', t => calls(t, 'd', async () => {
  fetch.mock.mockImplementation(async () => valid('fresh'));
  const relay = pendingRelay();
  const opening = group.signal({ ...host, members: smaller }, groupStart);
  await relay.requested;
  const { id } = group.state(third, room);
  await group.signal(third, groupJoin(id));
  relay.finish();
  const joined = await opening;
  assert.deepEqual(joined.peers, []);
  const current = await group.signal(host, { ...beat(id), room, self: joined.self, muted: false, cameraOff: false });
  assert.equal(current.peers[0].id, third.me);
  assert.equal(current.iceServers, undefined);
  group.removeMembers(host, room, [host.me, third.me]);
}));

test('provider failure leaves direct negotiation available and does not log secrets', t => calls(t, 'e', async () => {
  const warn = t.mock.method(console, 'warn', () => {});
  fetch.mock.mockImplementation(async () => { throw new Error(token); });
  const { id } = await signal(host, ring);
  await signal(guest, { action: 'accept', id });
  const res = await signal(host, beat(id));
  assert.equal(res.phase, 'joining');
  assert.deepEqual(res.iceServers, []);
  assert.equal(warn.mock.callCount(), 1);
  assert.ok(!JSON.stringify(warn.mock.calls[0].arguments).includes(token));
  await signal(host, { action: 'end', id });
}));
