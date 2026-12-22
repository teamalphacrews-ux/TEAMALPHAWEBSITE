const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { runInWorkspace } = require('../saas/tenantContext');
const { Channel, Post, Read } = require('../models/TeamChat');
const updates = require('../services/teamChatUpdates');

const studio = (letter = 'a', resetRevision = 0) => ({
  _id: letter.repeat(24), databaseName: 'studio_' + letter.repeat(24), resetRevision,
});
const [me, guest, other, removed] = ['1', '2', '3', '4'].map(n => n.repeat(24));
const members = new Map([me, guest, other].map(id => [id, { id, canProject: id !== other }]));
const ctx = { me, members, canProject: true };
const notify = room => runInWorkspace(studio(), () => updates.notify(ctx, room));

function response() {
  return Object.assign(new EventEmitter(), {
    statusCode: 200, replies: [],
    set() {}, status(code) { this.statusCode = code; return this; },
    json(data) { this.replies.push(data); },
  });
}

function listen(t, id, workspace = studio()) {
  const res = response();
  const waiting = t.mock.fn();
  res.once('teamChatWaiting', waiting);
  const req = { user: { id }, sessionId: 'session', query: { member: guest, room: 'general' } };
  runInWorkspace(workspace, () => updates.wait(req, res));
  assert.equal(waiting.mock.callCount(), res.statusCode === 200 ? 1 : 0);
  t.after(() => res.emit('close'));
  return res;
}

test('a direct wake is content-free, one-shot and scoped to the recipient and current studio revision', async t => {
  const recipient = listen(t, guest);
  const excluded = [listen(t, me), listen(t, other), listen(t, guest, studio('b')), listen(t, guest, studio('a', 1))];
  await notify('dm_' + guest);
  await notify('dm_' + guest);
  assert.deepEqual(recipient.replies, [{ wake: true }]);
  assert.equal(recipient.listenerCount('close'), 0);
  for (const res of excluded) assert.deepEqual(res.replies, []);
});

test('restricted General, channels, projects and removed users respect current membership', async t => {
  let doc = { memberIds: [me, other, removed] };
  t.mock.method(require('../services/studioArchiveGate'), 'withShared', (work, options) => {
    assert.equal(options.deferEffects, true);
    return work();
  });
  t.mock.method(Channel, 'findById', () => ({ select() { return this; }, lean: async () => doc }));
  const recipient = listen(t, guest);
  const restricted = listen(t, other);
  const inactive = listen(t, removed);
  await notify('general');
  assert.deepEqual(restricted.replies, [{ wake: true }]);
  assert.deepEqual(recipient.replies, []);
  assert.deepEqual(inactive.replies, []);
  const channel = 'ch_' + other;
  await notify(channel); // Absent or invalid channel metadata must not expand the audience.
  assert.deepEqual(recipient.replies, []);
  doc = { normalized: 'editing', memberIds: [me, guest] };
  const excluded = listen(t, other);
  await notify(channel);
  assert.deepEqual(recipient.replies, [{ wake: true }]);
  const projectMember = listen(t, guest);
  await notify('project_' + me);
  assert.deepEqual(projectMember.replies, [{ wake: true }]);
  assert.deepEqual(excluded.replies, []);
  assert.deepEqual(inactive.replies, []);
});

test('waits are bounded and release their slots on disconnect, wake and timeout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const closed = listen(t, guest);
  const first = listen(t, guest);
  const second = listen(t, guest);
  assert.equal(listen(t, guest).statusCode, 429);
  closed.emit('close');
  const replacement = listen(t, guest);
  assert.equal(replacement.statusCode, 200);
  t.mock.timers.tick(10000);
  await notify('dm_' + guest);
  assert.deepEqual(closed.replies, []);
  for (const res of [first, second, replacement]) {
    assert.deepEqual(res.replies, [{ wake: false }]);
    assert.equal(res.listenerCount('close'), 0);
  }
  assert.equal(listen(t, guest).statusCode, 200);
});

test('a channel removal suppresses an in-flight hint based on stale membership', async t => {
  const read = Promise.withResolvers();
  t.mock.method(require('../services/studioArchiveGate'), 'withShared', work => work());
  t.mock.method(Channel, 'findById', () => ({ select() { return this; }, lean: () => read.promise }));
  const recipient = listen(t, guest);
  const pending = notify('general');
  runInWorkspace(studio(), () => updates.membersRemoved());
  read.resolve({ memberIds: [me, guest] });
  await pending;
  assert.deepEqual(recipient.replies, []);
});

test('sends, rings, caller cancellations and group starts wake listeners, never negotiation or errors', async t => {
  const chat = require('../services/teamChat');
  const calls = require('../services/teamChatCall');
  const router = require('../routes/teamChatRoutes');
  for (const model of [Channel, Post, Read]) t.mock.method(model, 'init', async () => {});
  t.mock.method(chat, 'context', async () => ctx);
  t.mock.method(chat, 'send', async () => ({ message: { text: 'private' } }));
  t.mock.method(calls, 'signal', async (_, body, onWait) => {
    if (body.fail) throw Object.assign(new Error('Busy'), { status: 409 });
    if (body.action === 'heartbeat') onWait();
    return { sdp: 'private' };
  });
  t.mock.method(calls.group, 'signal', async (_, body, onWait) => {
    if (body.action === 'heartbeat') onWait();
    return { peers: [] };
  });
  const post = async (path, body) => {
    const endpoint = router.stack.find(layer => layer.route.path === path);
    const res = response();
    const waiting = t.mock.fn();
    res.once('teamChatWaiting', waiting);
    await runInWorkspace(studio(), () => endpoint.route.stack.at(-1).handle({ method: 'POST', route: endpoint.route, body }, res));
    assert.equal(waiting.mock.callCount(), body.action === 'heartbeat' ? 1 : 0);
    assert.equal(res.statusCode, body.fail ? 409 : 200);
  };
  const dm = 'dm_' + guest;
  const direct = listen(t, guest);
  await post('/calls', { room: dm, action: 'ring', fail: true });
  await post('/calls', { room: dm, action: 'answer' });
  await post('/calls', { room: dm, action: 'heartbeat' });
  assert.deepEqual(direct.replies, []);
  await post('/calls', { room: dm, action: 'ring' });
  assert.deepEqual(direct.replies, [{ wake: true }]);
  t.mock.method(calls, 'state', () => ({ id: 'live', phase: 'ringing', incoming: false, peer: { id: guest } }));
  const cancellations = listen(t, guest);
  await post('/calls', { id: 'old', action: 'end', fail: true });
  assert.deepEqual(cancellations.replies, []);
  await post('/calls', { id: 'live', action: 'end' });
  assert.deepEqual(cancellations.replies, [{ wake: true }]);
  const message = listen(t, guest);
  await post('/messages', { room: dm });
  assert.deepEqual(message.replies, [{ wake: true }]);
  const group = listen(t, guest);
  const room = 'project_' + me;
  await post('/group-calls', { room, action: 'heartbeat' });
  assert.deepEqual(group.replies, []);
  await post('/group-calls', { room, action: 'start' });
  assert.deepEqual(group.replies, [{ wake: true }]);
});
