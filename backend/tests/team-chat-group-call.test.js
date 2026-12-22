const assert = require('node:assert/strict');
const test = require('node:test');
const { Types } = require('mongoose');
const { Channel, Read } = require('../models/TeamChat');
const { runInWorkspace } = require('../saas/tenantContext');
const { group, signal } = require('../services/teamChatCall');

const studio = (char, resetRevision = 0) => ({
  _id: char.repeat(24), databaseName: 'studio_' + char.repeat(24), resetRevision,
});
const members = new Map(Array.from({ length: 13 }, (_, i) => {
  const id = (i + 1).toString(16).padStart(24, '0');
  return [id, { id, name: 'Member ' + i }];
}));
const people = [...members.keys()].map(me => ({ me, members, sessionId: 'session_' + me }));
const [host, guest, third] = people;
const start = { action: 'start', room: 'general', kind: 'video' };
const send = (ctx, body) => group.signal(ctx, { room: 'general', ...body });
const join = (ctx, id) => send(ctx, { action: 'join', id });
const heartbeat = (ctx, { id, self }, flags) =>
  send(ctx, { action: 'heartbeat', id, self, muted: false, cameraOff: false, ...flags });
const leave = (ctx, { id, self }) => send(ctx, { action: 'leave', id, self });

// A missing General record is the default, workspace-wide channel.
const lookup = record => ({ select() { return this; }, lean: async () => record });
test.beforeEach(t => {
  t.mock.method(Channel, 'findById', () => lookup(null));
});

test('channel removal evicts active seats, blocks in-flight joins and releases occupancy in that room only', () =>
  runInWorkspace(studio('1'), async () => {
    const room = 'ch_' + 'a'.repeat(24);
    const channel = { _id: room, normalized: 'production' };
    Channel.findById.mock.mockImplementation(key => lookup(key === room ? { ...channel } : null));
    const a = await send(host, { ...start, room });
    const b = await send(guest, { action: 'join', id: a.id, room });
    const other = await send(people[3], start);
    await runInWorkspace(studio('1', 1), () => group.removeMembers(host, room, [guest.me]));
    await runInWorkspace(studio('2'), () => group.removeMembers(host, room, [guest.me]));
    assert.equal(group.state(host, room).count, 2);

    const pending = send(third, { action: 'join', id: a.id, room });
    channel.memberIds = [new Types.ObjectId(host.me)];
    group.removeMembers(host, room, [guest.me, third.me, people[3].me]);
    assert.equal(group.state(host, room).count, 1);
    await assert.rejects(pending, { status: 409 });
    assert.deepEqual((await heartbeat(host, a, { room })).peers, []);
    await assert.rejects(heartbeat(guest, b, { room }), { status: 404 });
    await assert.rejects(send(guest, { action: 'join', id: a.id, room }), { status: 404 });
    assert.equal((await join(guest, other.id)).peers.length, 1);
    group.removeMembers(host, 'general', [guest.me]);
    assert.equal(group.state(host, 'general').count, 1);

    channel.memberIds.push(new Types.ObjectId(guest.me));
    const again = await send(guest, { action: 'join', id: a.id, room });
    assert.notEqual(again.self, b.self);
    await assert.rejects(heartbeat(guest, b, { room }), { status: 409 });
    group.removeMembers(host, room, [host.me, guest.me]);
    assert.equal(group.state(host, room), undefined);
  }));

test('removing a member while General is starting cannot leave a new call behind', () =>
  runInWorkspace(studio('3'), async () => {
    const pending = send(guest, start);
    group.removeMembers(host, 'general', [guest.me]);
    await assert.rejects(pending, { status: 409 });
    assert.equal(group.state(host, 'general'), undefined);
  }));

test('only the intended pair of joined sessions can exchange matching descriptions', () =>
  runInWorkspace(studio('a'), async () => {
    const a = await send(host, start);
    const b = await join(guest, a.id);
    const c = await join(third, a.id);
    const [[from, sender], [to, recipient]] = a.self < b.self ? [[host, a], [guest, b]] : [[guest, b], [host, a]];
    const audio = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n';
    const sdp = audio + 'm=video 9 UDP/TLS/RTP/SAVPF 96\r\n';
    const offer = { action: 'offer', id: a.id, self: sender.self, to: recipient.self, sdp };
    const answer = { action: 'answer', id: a.id, self: recipient.self, to: sender.self, sdp: sdp + 'a=sendrecv\r\n' };
    await assert.rejects(send(from, { ...offer, sdp: audio }), { status: 400 });
    await assert.rejects(send(from, { ...offer, sdp: sdp + 'x'.repeat(32768) }), { status: 400 });
    await assert.rejects(send(from, { ...offer, to: sender.self }), { status: 409 });
    await assert.rejects(send(third, offer), { status: 409 });
    await assert.rejects(send(to, { ...answer, action: 'offer' }), { status: 409 });
    await assert.rejects(send(to, answer), { status: 409 });
    await send(from, offer);
    const pending = await heartbeat(to, recipient, { muted: true, cameraOff: true });
    assert.equal(pending.peers.find(p => p.key === sender.self).sdp, sdp);
    await send(to, answer);
    const connected = await heartbeat(from, sender);
    const seen = connected.peers.find(p => p.key === recipient.self);
    assert.equal(seen.sdp, answer.sdp);
    assert.equal(seen.id, to.me);
    assert.ok(seen.muted && seen.cameraOff);
    assert.ok((await heartbeat(third, c)).peers.every(p => !p.sdp));

    // Leaving and rejoining must make delayed signaling for the old key harmless.
    await leave(to, recipient);
    const again = await join(to, a.id);
    assert.notEqual(again.self, recipient.self);
    await assert.rejects(send(from, offer), { status: 409 });
    await assert.rejects(leave(to, recipient), { status: 409 });
    const current = await heartbeat(from, sender);
    assert.ok(!current.peers.some(p => p.sdp || p.key === recipient.self));
    assert.ok(current.peers.some(p => p.key === again.self));
  }));

test('membership, reset revision, browser session and workspace all constrain participation', () =>
  runInWorkspace(studio('b'), async () => {
    await assert.rejects(send({ ...host, sessionId: null }, start), { status: 403 });
    const a = await send(host, start);
    const b = await join(guest, a.id);
    const elsewhere = { ...host, sessionId: 'other-browser' };
    await assert.rejects(heartbeat(elsewhere, a), { status: 409 });
    await assert.rejects(leave(elsewhere, a), { status: 409 });
    await assert.rejects(join(elsewhere, a.id), { status: 409 });
    for (const other of [studio('c'), studio('b', 1)]) {
      await runInWorkspace(other, async () => {
        assert.equal(group.state(host, 'general'), undefined);
        await assert.rejects(join(third, a.id), { status: 409 });
        await assert.rejects(heartbeat(host, a), { status: 409 });
      });
    }
    const reduced = new Map(members);
    reduced.delete(guest.me);
    assert.deepEqual((await heartbeat({ ...host, members: reduced }, a)).peers, []);
    await assert.rejects(heartbeat(guest, b), { status: 409 });
  }));

test('a voice call admits 12 including the host, rejects the 13th and reuses a vacated seat', () =>
  runInWorkspace(studio('d'), async () => {
    const call = await send(host, { ...start, kind: 'voice' });
    const attempts = await Promise.allSettled(people.slice(1).map(person => join(person, call.id)));
    assert.equal(attempts.filter(a => a.status === 'fulfilled').length, 11);
    const rejected = attempts.findIndex(a => a.status === 'rejected');
    assert.equal(attempts[rejected].reason.status, 409);
    assert.match(attempts[rejected].reason.message, /call is full/);
    assert.deepEqual(group.state(host, 'general'), { id: call.id, kind: 'voice', count: 12, limit: 12 });
    await leave(host, call);
    const last = await join(people[rejected + 1], call.id);
    assert.equal(last.peers.length, 11);
    assert.ok(last.peers.every(p => p.key !== call.self && p.key !== last.self));
    await assert.rejects(join(host, call.id), { status: 409 });
  }));

test('all 66 pairs in a full video call receive only their own offers and answers', () =>
  runInWorkspace(studio('4'), async () => {
    const call = await send(host, start);
    const joined = await Promise.all(people.slice(1, 12).map(person => join(person, call.id)));
    await assert.rejects(join(people[12], call.id), { status: 409 });
    const participants = [call, ...joined].map(({ self }, i) => ({ self, ctx: people[i] }));
    const description = (from, to) =>
      'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:' + from + '-' + to + '\r\n';
    for (const action of ['offer', 'answer']) {
      const signals = [];
      for (const { ctx, self } of participants) {
        for (const { self: to } of participants) {
          if (action === 'offer' ? self < to : self > to) {
            signals.push(send(ctx, { action, id: call.id, self, to, sdp: description(self, to) }));
          }
        }
      }
      assert.equal(signals.length, 66);
      await Promise.all(signals);
      for (const { ctx, self } of participants) {
        const { peers } = await heartbeat(ctx, { id: call.id, self });
        assert.equal(peers.length, 11);
        for (const peer of peers) {
          const recipient = action === 'offer' ? self > peer.key : self < peer.key;
          assert.equal(peer.sdp, recipient ? description(peer.key, self) : undefined);
        }
      }
    }
  }));

test('direct calls and group calls share the busy check in both directions', t =>
  runInWorkspace(studio('e'), async () => {
    t.mock.method(Read, 'findById', () => ({ select() { return this; }, lean: async () => null }));
    const ring = { action: 'ring', room: 'dm_' + guest.me, kind: 'voice' };
    const a = await send(host, start);
    await assert.rejects(signal(host, ring), { status: 409 });
    await assert.rejects(signal(guest, { ...ring, room: 'dm_' + host.me }), { status: 409 });
    const dm = await signal(third, ring);
    await assert.rejects(join(guest, a.id), { status: 409 });
    await assert.rejects(join(third, a.id), { status: 409 });
    await signal(third, { action: 'end', id: dm.id });
    assert.equal((await join(guest, a.id)).peers.length, 1);
  }));

test('heartbeats keep only the polling participant alive and stale sessions release the room', t =>
  runInWorkspace(studio('f'), async () => {
    let now = 100000;
    t.mock.method(Date, 'now', () => now);
    const a = await send(host, start);
    const b = await join(guest, a.id);
    now += 20000;
    assert.equal((await heartbeat(guest, b)).peers.length, 1);
    now += 11000;
    assert.deepEqual((await heartbeat(guest, b)).peers, []);
    await assert.rejects(heartbeat(host, a), { status: 409 });
    now += 31000;
    assert.equal(group.state(host, 'general'), undefined);
    assert.notEqual((await send(host, start)).id, a.id);
  }));

test('relay credentials are temporary, bound to the joining seat and excluded from chat metadata', () =>
  runInWorkspace(studio('0'), async () => {
    const { TEAM_CHAT_ICE_URLS: urls, TEAM_CHAT_TURN_SECRET: secret } = process.env;
    try {
      process.env.TEAM_CHAT_ICE_URLS = 'stun:relay.example.test:3478, turns:relay.example.test:5349?transport=tcp';
      delete process.env.TEAM_CHAT_TURN_SECRET;
      const a = await send(host, start);
      assert.deepEqual(a.iceServers, [{ urls: ['stun:relay.example.test:3478'] }]);
      process.env.TEAM_CHAT_TURN_SECRET = 'relay-unit-test-only';
      const b = await join(guest, a.id);
      const relay = b.iceServers[1];
      assert.deepEqual(relay.urls, ['turns:relay.example.test:5349?transport=tcp']);
      const [expiration, key] = relay.username.split(':');
      assert.equal(key, b.self);
      assert.ok(Number(expiration) > Date.now() / 1000);
      assert.ok(Number(expiration) <= Date.now() / 1000 + 3600);
      assert.equal(typeof relay.credential, 'string');
      assert.ok(relay.credential && !JSON.stringify(b).includes(process.env.TEAM_CHAT_TURN_SECRET));
      assert.ok(!('iceServers' in group.state(host, 'general')));
      assert.ok(!('iceServers' in await heartbeat(host, a)));
      await leave(host, a);
      await leave(guest, b);
    } finally {
      if (urls === undefined) delete process.env.TEAM_CHAT_ICE_URLS;
      else process.env.TEAM_CHAT_ICE_URLS = urls;
      if (secret === undefined) delete process.env.TEAM_CHAT_TURN_SECRET;
      else process.env.TEAM_CHAT_TURN_SECRET = secret;
    }
  }));

test('joins, description delivery and removals wake a session without sending data before reauthorization', () =>
  runInWorkspace(studio('5'), async () => {
    const a = await send(host, start);
    const { revision } = await heartbeat(host, a);
    await assert.rejects(heartbeat(host, a, { since: -1 }), { status: 400 });
    await assert.rejects(heartbeat(host, a, { since: 0.5 }), { status: 400 });
    const first = heartbeat(host, a, { since: revision });
    const b = await join(guest, a.id);
    assert.deepEqual(await first, { wake: true });
    const [[from, sender], [to, recipient]] = a.self < b.self ? [[host, a], [guest, b]] : [[guest, b], [host, a]];
    const before = await heartbeat(to, recipient);
    const pending = heartbeat(to, recipient, { since: before.revision });
    const sdp = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n';
    await send(from, { action: 'offer', id: sender.id, self: sender.self, to: recipient.self, sdp });
    assert.deepEqual(await pending, { wake: true });
    await assert.rejects(heartbeat({ ...to, sessionId: 'other' }, recipient, { since: before.revision }), { status: 409 });
    const received = await heartbeat(to, recipient, { since: before.revision });
    assert.equal(received.peers[0].sdp, sdp);
    assert.equal((await heartbeat(to, recipient, { since: before.revision })).peers[0].sdp, sdp);
    const change = heartbeat(to, recipient, { since: received.revision });
    await heartbeat(from, sender, { muted: true });
    assert.deepEqual(await change, { wake: true });
    const muted = await heartbeat(to, recipient, { since: received.revision });
    assert.ok(muted.peers[0].muted);
    assert.equal(muted.peers[0].sdp, undefined);
    const revoked = heartbeat(to, recipient, { since: muted.revision });
    await new Promise(resolve => setImmediate(resolve));
    group.removeMembers(host, 'general', [to.me]);
    assert.deepEqual(await revoked, { wake: true });
    await assert.rejects(heartbeat(to, recipient, { since: muted.revision }), { status: 409 });
    await leave(from, sender);
  }));

test('group waits release the workspace lease after room and seat checks, before waiting', t =>
  runInWorkspace(studio('6'), async () => {
    const onWait = t.mock.fn();
    const { id, self } = await group.signal(host, start, onWait);
    const check = { action: 'heartbeat', room: start.room, id, self, muted: false, cameraOff: false };
    const { revision } = await group.signal(host, check, onWait);
    await assert.rejects(group.signal(guest, { ...check, since: revision }, onWait), { status: 409 });
    assert.equal(onWait.mock.callCount(), 0);
    const pending = group.signal(host, { ...check, since: revision }, onWait);
    assert.equal(onWait.mock.callCount(), 0);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(onWait.mock.callCount(), 1);
    const b = await join(guest, id);
    assert.deepEqual(await pending, { wake: true });
    assert.equal((await group.signal(host, { ...check, since: revision }, onWait)).peers.length, 1);
    assert.equal(onWait.mock.callCount(), 1);
    await leave(guest, b);
    await leave(host, { id, self });
  }));
