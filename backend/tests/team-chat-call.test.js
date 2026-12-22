const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const { Read } = require('../models/TeamChat');

// DM resolution also looks up the peer's read receipt. Signaling does not consume it.
beforeEach(t => { t.mock.method(Read, 'findById', () => ({ select() { return this; }, lean: async () => null })); });
const { runInWorkspace } = require('../saas/tenantContext');
const { state, signal } = require('../services/teamChatCall');

const studio = (id, resetRevision = 0) => ({ _id: id.repeat(24), databaseName: 'studio_' + id.repeat(24), resetRevision });
const members = new Map(['Asha', 'Mira', 'Leon'].map((name, i) => {
  const id = String(i + 1).repeat(24);
  return [id, { id, name }];
}));
const [caller, guest, other] = [...members.keys()].map(me => ({ me, members, sessionId: 'session_' + me }));
const ring = { action: 'ring', room: 'dm_' + guest.me, kind: 'voice' };
const sdp = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n';
const video = sdp + 'm=video 9 UDP/TLS/RTP/SAVPF 96\r\n';
const empty = { id: null };
const heartbeat = (ctx, id) => signal(ctx, { action: 'heartbeat', id });

test('calls accept only two authorized members and enforce one active session per participant', async () => {
  await runInWorkspace(studio('a'), async () => {
    await assert.rejects(signal(caller, { ...ring, room: 'general' }), { status: 400 });
    await assert.rejects(signal(caller, { ...ring, room: 'dm_' + caller.me }), { status: 404 });
    await assert.rejects(signal(caller, { ...ring, room: 'dm_' + 'f'.repeat(24) }), { status: 404 });
    await assert.rejects(signal({ ...caller, sessionId: null }, ring), { status: 403 });
    const { id } = await signal(caller, ring);
    assert.ok(id);
    assert.equal(state(guest).incoming, true);
    assert.equal(state(guest).peer.name, 'Asha');
    assert.deepEqual(state(other), empty);
    await assert.rejects(signal(other, ring), { status: 409 });
    await assert.rejects(signal(other, { action: 'accept', id }), { status: 409 });
    await assert.rejects(signal(caller, { action: 'accept', id }), { status: 409 });
    await assert.rejects(signal(caller, { action: 'offer', id, sdp }), { status: 409 });
    await assert.rejects(signal(guest, { action: 'accept', id, sdp }), { status: 400 });
    assert.deepEqual(await signal(guest, { action: 'end', id }), empty);
    assert.deepEqual(await heartbeat(caller, id), empty);
  });
});

test('only joined sessions receive peer descriptions, and only through direct signaling', async () => {
  await runInWorkspace(studio('b'), async () => {
    const { id } = await signal(caller, { ...ring, kind: 'video' });
    assert.equal((await signal(guest, { action: 'accept', id })).phase, 'joining');
    await assert.rejects(signal(caller, { action: 'offer', id, sdp }), { status: 400 });
    await assert.rejects(signal(caller, { action: 'offer', id, sdp: video + 'A'.repeat(32768) }), { status: 400 });
    await assert.rejects(signal(guest, { action: 'offer', id, sdp: video }), { status: 409 });
    assert.equal((await signal(caller, { action: 'offer', id, sdp: video })).phase, 'offered');
    const otherSession = { ...guest, sessionId: 'elsewhere' };
    assert.deepEqual(state(otherSession), empty);
    await assert.rejects(heartbeat(otherSession, id), { status: 409 });
    await assert.rejects(signal(otherSession, { action: 'end', id }), { status: 409 });
    assert.equal(state(guest).sdp, undefined);
    assert.equal((await heartbeat(guest, id)).sdp, video);
    assert.equal((await heartbeat(caller, id)).sdp, undefined);
    const answer = video + 'a=sendrecv\r\n';
    assert.equal((await signal(guest, { action: 'answer', id, sdp: answer })).phase, 'active');
    assert.equal(state(caller).sdp, undefined);
    assert.equal((await heartbeat(caller, id)).sdp, answer);
    assert.equal((await heartbeat(guest, id)).sdp, video);
    assert.deepEqual(await heartbeat(other, id), empty);
    await signal(caller, { action: 'end', id });
    assert.deepEqual(state(guest), empty);
  });
});

test('workspace changes, reset, and removed membership each prevent stale call access', async () => {
  const { id } = await runInWorkspace(studio('c'), () => signal(caller, ring));
  for (const context of [studio('d'), studio('c', 1)]) {
    await runInWorkspace(context, async () => {
      assert.deepEqual(await heartbeat(guest, id), empty);
      await assert.rejects(signal(guest, { action: 'accept', id }), { status: 409 });
    });
  }
  await runInWorkspace(studio('c'), () => {
    const reduced = new Map(members);
    reduced.delete(guest.me);
    assert.deepEqual(state({ ...caller, members: reduced }), empty);
    assert.deepEqual(state(guest), empty);
  });
});

test('unanswered rings and abandoned sessions expire even when the other browser keeps polling', async t => {
  let now = 100000;
  t.mock.method(Date, 'now', () => now);
  await runInWorkspace(studio('e'), async () => {
    await signal(caller, ring);
    now += 41000;
    assert.deepEqual(state(guest), empty);
    const { id } = await signal(caller, ring);
    await signal(guest, { action: 'accept', id });
    now += 20000;
    assert.equal((await heartbeat(guest, id)).phase, 'joining');
    now += 11000;
    assert.deepEqual(await heartbeat(guest, id), empty);
    assert.deepEqual(await heartbeat(caller, id), empty);
  });
});

test('a direct wake contains no peer data and retries replay only unacknowledged descriptions', async () => {
  await runInWorkspace(studio('6'), async () => {
    const { id } = await signal(caller, { ...ring, kind: 'video' });
    const check = (ctx, since, flags) => signal(ctx,
      { action: 'heartbeat', id, since, muted: false, cameraOff: false, ...flags });
    const ringing = await heartbeat(caller, id);
    assert.equal(ringing.iceServers, undefined);
    await assert.rejects(check(caller, -1), { status: 400 });
    await assert.rejects(check(caller, '0'), { status: 400 });
    await assert.rejects(check(caller, 0, { muted: 1 }), { status: 400 });
    await assert.rejects(check(guest, 0), { status: 409 });
    const accepted = check(caller, ringing.revision);
    await signal(guest, { action: 'accept', id });
    assert.deepEqual(await accepted, { wake: true });
    const joining = await check(caller, ringing.revision);
    const waiting = await heartbeat(guest, id);
    const offered = check(guest, waiting.revision);
    await signal(caller, { action: 'offer', id, sdp: video });
    assert.deepEqual(await offered, { wake: true });
    await assert.rejects(check({ ...guest, sessionId: 'replacement' }, waiting.revision), { status: 409 });
    await assert.rejects(check({ ...guest, frozenMembers: new Set([guest.me]) }, waiting.revision), { status: 403 });
    assert.equal((await check(guest, waiting.revision)).sdp, video);
    const received = await check(guest, waiting.revision);
    assert.equal(received.sdp, video);
    const answered = check(caller, joining.revision);
    await signal(guest, { action: 'answer', id, sdp: video });
    assert.deepEqual(await answered, { wake: true });
    const connected = await check(caller, joining.revision);
    assert.equal(connected.sdp, video);
    const toggled = check(caller, connected.revision);
    const ended = check(guest, received.revision, { cameraOff: true, muted: true });
    assert.deepEqual(await toggled, { wake: true });
    const updated = await check(caller, connected.revision);
    assert.ok(updated.remoteMuted && updated.remoteCameraOff);
    assert.equal(updated.sdp, undefined);
    assert.equal(state(caller).remoteMuted, undefined);
    await signal(caller, { action: 'end', id });
    assert.deepEqual(await ended, { wake: true });
    assert.deepEqual(await check(guest, received.revision), empty);
  });
});

test('a direct call issues distinct temporary relay identities only after acceptance', () =>
  runInWorkspace(studio('7'), async () => {
    const previous = process.env;
    try {
      process.env = { ...previous, TEAM_CHAT_ICE_URLS: 'turn:relay.example.test:3478', TEAM_CHAT_TURN_SECRET: 'unit-test' };
      const invitation = await signal(caller, ring);
      const { id } = invitation;
      assert.ok(!('iceServers' in invitation));
      assert.ok(!('iceServers' in await heartbeat(caller, id)));
      await signal(guest, { action: 'accept', id });
      const [a] = (await heartbeat(caller, id)).iceServers;
      const [b] = (await heartbeat(guest, id)).iceServers;
      assert.notEqual(a.username, b.username);
      assert.ok(a.credential && b.credential);
      assert.ok(!a.username.includes(caller.sessionId) && !b.username.includes(guest.sessionId));
      assert.ok(!('iceServers' in state(guest)));
      assert.ok(!('iceServers' in await heartbeat(other, id)));
      await signal(caller, { action: 'end', id });
    } finally {
      process.env = previous;
    }
  }));

test('idle waits end after three seconds without inventing a change', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await runInWorkspace(studio('8'), async () => {
    const { id } = await signal(caller, ring);
    const { revision } = await heartbeat(caller, id);
    const idle = signal(caller, { action: 'heartbeat', id, since: revision, muted: false, cameraOff: true });
    t.mock.timers.tick(3000);
    assert.deepEqual(await idle, { wake: false });
    await signal(caller, { action: 'end', id });
  });
});

test('a direct workspace lease releases only for an authorized wait, never a snapshot or stale session', async t => {
  await runInWorkspace(studio('9'), async () => {
    const onWait = t.mock.fn();
    const { id } = await signal(caller, ring, onWait);
    const { revision } = await signal(caller, { action: 'heartbeat', id }, onWait);
    const check = { action: 'heartbeat', id, since: revision, muted: false, cameraOff: true };
    await assert.rejects(signal({ ...caller, sessionId: 'stale' }, check, onWait), { status: 409 });
    assert.equal(onWait.mock.callCount(), 0);
    const pending = signal(caller, check, onWait);
    assert.equal(onWait.mock.callCount(), 1);
    await signal(guest, { action: 'accept', id }, onWait);
    assert.deepEqual(await pending, { wake: true });
    assert.equal((await signal(caller, check, onWait)).phase, 'joining');
    assert.equal(onWait.mock.callCount(), 1);
    await signal(caller, { action: 'end', id });
  });
});
