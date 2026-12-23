const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const express = require('express');

test('internal team chat with real workspace sessions', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires a disposable local Mongo replica set',
}, async t => {
  await require('./platformRegistry').startRegistry(t);
  Object.assign(process.env, { SAAS_ENABLED: 'true', JWT_SECRET: randomUUID(), BACKUP_SECRET: randomUUID(), FRONTEND_URL: 'https://example.test' });
  require('../saas/tenantModels').installTenantModels();
  const { Account, Membership, Workspace } = require('../saas/models');
  const { issueSession, provisionWorkspace, localMember } = require('../saas/service');
  const gate = require('../services/studioArchiveGate');
  const { runInWorkspace } = require('../saas/tenantContext');
  const app = express();
  app.use(express.json(), require('../saas/access').createWorkspaceMiddleware());
  app.use('/api/team-chat', require('../middleware/auth'), require('../middleware/requireAdmin'),
    require('../middleware/requireTeamChat'), require('../routes/teamChatRoutes'));
  require('../models/Photographer'); // Task listings populate the crew reference.
  app.use('/api/tasks', require('../routes/taskRoutes'));
  app.use('/api', require('../routes/contactRoutes'));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));

  async function api(actor, path, body, status = 200, method = body ? 'POST' : 'GET') {
    const headers = { 'Content-Type': 'application/json' };
    if (actor) headers.Authorization = 'Bearer ' + actor.token;
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method, headers, body: JSON.stringify(body),
    });
    const data = await res.json();
    assert.equal(res.status, status, [method, path, data.msg || data.error].join(' '));
    if (res.ok && path.startsWith('team-chat')) assert.match(res.headers.get('cache-control') || '', /no-store/);
    return data;
  }
  const view = (actor, room, status = 200) => api(actor, 'team-chat?room=' + room, undefined, status);
  const post = (actor, room, text, extra, status) =>
    api(actor, 'team-chat/messages', { room, text, nonce: randomUUID(), ...extra }, status);
  const change = (actor, id, body, status) => api(actor, 'team-chat/messages/' + id, body, status, 'PATCH');
  const groupCall = (actor, data, status) => api(actor, 'team-chat/group-calls', data, status);
  const clearChat = (actor, room, through, status = 200) =>
    api(actor, 'team-chat/conversation?room=' + room + '&through=' + through, undefined, status, 'DELETE');
  const setMembers = (actor, room, memberIds, version, status) =>
    api(actor, 'team-chat/channels/' + room + '/members', { memberIds, version }, status, 'PATCH');

  const newPerson = firstName => Account.create({ firstName, email: firstName + '@example.test', passwordHash: randomUUID() });
  const studioOwner = await newPerson('Owner');
  async function studio(name) {
    const { workspace, membership } = await provisionWorkspace(studioOwner, name);
    const ready = await Workspace.findByIdAndUpdate(workspace._id, {
      $set: { planId: 'scale', seatLimit: 20, subscriptionStatus: 'active' }, $unset: { setupStep: 1 },
    }, { returnDocument: 'after' });
    return { workspace: ready, session: await issueSession(studioOwner, ready, membership, { headers: {} }) };
  }
  const { workspace, session: owner } = await studio('North');
  const { session: south } = await studio('South');
  async function member(name, moduleAccess, role = 'staff') {
    const person = await newPerson(name);
    const user = await localMember(workspace, person, role);
    await runInWorkspace(workspace, () => gate.withShared(() =>
      require('../models/User').updateOne({ _id: user._id }, { $set: { moduleAccess } })));
    const membership = await Membership.create({
      workspaceId: workspace._id, accountId: person._id, localUserId: user._id, role,
    });
    return issueSession(person, workspace, membership, { headers: {} });
  }
  const staff = await member('Crew', ['projects', 'teamChat']);
  const chatOnly = await member('Editor', ['teamChat']);
  const manager = await member('Manager', ['projects', 'teamChat'], 'admin');
  const noChat = await member('Excluded', ['projects']);

  await t.test('a cached startup failure cannot block chat reads or bypass write preparation', async check => {
    const { Post } = require('../models/TeamChat');
    const model = runInWorkspace(workspace, () => Post.db.models.TeamPost);
    const failed = Object.assign(new Error('private document, address and query'), { name: 'MongoServerError', code: 91 });
    const errors = check.mock.method(console, 'error', () => {});
    check.mock.method(model, 'init', async () => { throw failed; });
    const original = model.createIndexes;
    let attempts = 0;
    check.mock.method(model, 'createIndexes', async function () {
      if (++attempts === 1) throw failed;
      return original.call(this);
    });
    assert.equal((await api(owner, 'team-chat')).room.key, 'general');
    await view(noChat, 'general', 403);
    assert.equal(attempts, 0);
    const denied = await post(owner, 'general', 'must not persist', {}, 503);
    assert.equal(denied.error, 'Team chat is temporarily unavailable. Please retry.');
    assert.equal((await view(owner, 'general')).messages.length, 0);
    assert.equal((await api(south, 'team-chat')).room.key, 'general');
    const room = await api(owner, 'team-chat/channels', { name: 'Recovery A' });
    assert.equal(attempts, 1, 'creating a channel does not require post storage');
    const nonce = randomUUID();
    await Promise.all([1, 2].map(() => post(owner, room.key, 'Recovered', { nonce })));
    assert.equal((await view(owner, room.key)).messages.length, 1);
    assert.equal(attempts, 2);
    await api(owner, 'team-chat/channels', { name: 'Recovery A' }, 409);
    assert.equal(attempts, 2);
    assert.ok(errors.mock.calls.some(c => c.arguments.includes(91)));
    assert.doesNotMatch(JSON.stringify(errors.mock.calls.map(c => c.arguments)), /private document/);
  });

  await t.test('a collection cap blocks missing storage, then a retry uses verified tenant indexes', async check => {
    const { workspace: target, session } = await studio('Storage');
    const { Post } = require('../models/TeamChat');
    const { TeamPost, TeamRead, TeamChannel } = runInWorkspace(target, () => Post.db.models);
    const errors = check.mock.method(console, 'error', () => {});
    const full = Object.assign(new Error('already using 500 collections of 500 private-details'), {
      code: 8000, name: 'MongoServerError',
    });
    const denied = async () => { throw full; };
    for (const model of [TeamPost, TeamChannel, TeamRead]) {
      check.mock.method(model, 'init', denied);
      check.mock.method(model, 'createCollection', denied);
    }
    const absent = () => ({ toArray: async () => { throw Object.assign(new Error(), { code: 26 }); } });
    check.mock.method(TeamRead.collection, 'listIndexes', absent);
    const missing = check.mock.method(TeamPost.collection, 'listIndexes', absent);
    const nonce = randomUUID();
    const result = await post(session, 'general', 'Keep this draft', { nonce }, 503);
    assert.equal(result.code, 'CHAT_STORAGE_LIMIT');
    assert.equal((await view(session, 'general')).messages.length, 0);
    missing.mock.restore();
    const verify = check.mock.method(TeamPost.collection, 'listIndexes');
    const saved = await Promise.all([1, 2].map(() => post(session, 'general', 'Keep this draft', { nonce })));
    assert.equal(saved[0].message.id, saved[1].message.id);
    assert.equal(verify.mock.callCount(), 1);
    assert.equal((await view(session, 'general')).messages.length, 1);
    assert.equal((await view(south, 'general')).messages.length, 0);
    assert.equal((await api(session, 'team-chat/preferences', { room: 'general', favorite: true }, 503, 'PATCH')).code, 'CHAT_STORAGE_LIMIT');
    assert.doesNotMatch(JSON.stringify([result, errors.mock.calls.map(c => c.arguments)]), /private-details/);
  });

  await t.test('only chat-enabled members appear in the directory and can use channels', async () => {
    await api(null, 'team-chat', undefined, 401);
    await view(noChat, 'general', 403);
    await post(noChat, 'general', 'Forbidden', {}, 403);
    const start = await api(chatOnly, 'team-chat');
    assert.equal(start.me, chatOnly.user.id);
    assert.equal(start.room.key, 'general');
    assert.equal(start.groupCallLimit, 12);
    assert.deepEqual(new Map(start.members.map(m => [m.id, m.role])), new Map([
      [owner.user.id, 'owner'], [manager.user.id, 'admin'], [staff.user.id, 'staff'], [chatOnly.user.id, 'staff'],
    ]));
    const ownMembership = await Membership.findOne({ workspaceId: workspace._id, localUserId: chatOnly.user.id });
    assert.equal(start.members.find(m => m.id === chatOnly.user.id).joinedAt, ownMembership.createdAt.toISOString());
    assert.doesNotMatch(JSON.stringify(start), /@example\.test|Excluded|passwordHash/i);
    const channel = await api(owner, 'team-chat/channels', { name: 'Editing' });
    await api(owner, 'team-chat/channels', { name: ' eDiTiNg ' }, 409);
    assert.match(channel.key, /^ch_[a-f0-9]{24}$/);
    const { message } = await post(chatOnly, channel.key, 'First edit ready');
    assert.equal((await view(staff, channel.key)).messages.at(-1).id, message.id);
    await view(south, channel.key, 404);
    assert.doesNotMatch(JSON.stringify(await api(south, 'team-chat')), /First edit ready|Editing/);
  });

  await t.test('restricted channels validate active studio members and protect membership edits', async () => {
    const initial = [owner.user.id, manager.user.id, staff.user.id];
    const name = 'Shoot coordination';
    for (const id of [south.user.id, noChat.user.id, staff.user.id, 'invalid', { id: chatOnly.user.id }]) {
      await api(staff, 'team-chat/channels', { name, memberIds: [...initial, id] }, 400);
    }
    const { key } = await api(staff, 'team-chat/channels', { name, memberIds: initial });
    const { room } = await view(staff, key);
    assert.equal(room.version, 0);
    assert.equal(room.restricted, true);
    assert.deepEqual([...room.memberIds].sort(), [...initial].sort());
    assert.equal(room.canManageMembers, true, 'staff who created this channel can manage it');
    assert.equal((await view(manager, key)).room.canManageMembers, true);
    assert.equal((await view(owner, key)).room.canManageMembers, true);
    await view(chatOnly, key, 404);
    await setMembers(chatOnly, key, null, 0, 404);
    await setMembers(south, key, null, 0, 404);
    await setMembers(noChat, key, null, 0, 403);
    for (const id of [noChat.user.id, south.user.id, owner.user.id]) {
      await setMembers(owner, key, [...initial, id], 0, 400);
    }
    await setMembers(staff, key, [staff.user.id, manager.user.id], 0, 400);
    await setMembers(staff, key, [owner.user.id, manager.user.id], 0, 400);
    await setMembers(owner, 'dm_' + manager.user.id, initial, 0, 404);
    await setMembers(staff, key, [...initial, chatOnly.user.id], 0);
    const invited = (await view(chatOnly, key)).room;
    assert.equal(invited.version, 1);
    assert.equal(invited.canManageMembers, false);
    await setMembers(chatOnly, key, null, 1, 403);
    await setMembers(owner, key, initial, 0, 409);
    assert.ok((await view(chatOnly, key)).room.memberIds.includes(chatOnly.user.id));
    await setMembers(manager, key, null, 1);
    assert.equal((await view(staff, key)).room.restricted, false);
  });

  await t.test('removing a member revokes messages, files, typing and an active call without deleting history', async () => {
    const { key: room } = await api(owner, 'team-chat/channels', { name: 'Production review' });
    const { message } = await post(staff, room, 'Private edit list');
    const form = new FormData();
    form.set('room', room);
    form.set('nonce', randomUUID());
    form.set('file', new Blob(['%PDF-1.4\n%%EOF'], { type: 'application/pdf' }), 'proof.pdf');
    const upload = await fetch('http://127.0.0.1:' + server.address().port + '/api/team-chat/attachments', {
      method: 'POST', headers: { Authorization: 'Bearer ' + owner.token }, body: form,
    });
    assert.equal(upload.status, 200);
    const file = 'team-chat/messages/' + (await upload.json()).message.id + '/file?room=' + room;
    const start = await groupCall(owner, { action: 'start', room, kind: 'voice' });
    const join = { action: 'join', room, id: start.id };
    const peer = await groupCall(staff, join);
    try {
      await api(staff, 'team-chat/preferences', { room, favorite: true }, 200, 'PATCH');
      await api(staff, 'team-chat/typing', { room, active: true });
      assert.deepEqual((await view(owner, room)).typing, ['Crew']);
      await setMembers(owner, room, [owner.user.id, manager.user.id], 0);
      const remaining = await view(owner, room);
      assert.equal(remaining.room.groupCall.count, 1);
      assert.deepEqual(remaining.typing, []);
      assert.equal(remaining.messages[0].text, message.text);
      const inbox = await view(staff, 'general');
      const serialized = JSON.stringify(inbox);
      assert.doesNotMatch(serialized, /Production review|Private edit list|proof\.pdf/);
      assert.ok(!serialized.includes(room) && !serialized.includes(start.id));
      await view(staff, room, 404);
      await view(staff, room + '&q=Private', 404);
      await post(staff, room, 'Revoked', {}, 404);
      await post(staff, 'general', undefined, { forward: { room, id: message.id } }, 404);
      await change(staff, message.id, { room, text: 'Edited' }, 404);
      await clearChat(staff, room, message.id, 404);
      await api(staff, file, undefined, 404);
      await api(staff, 'team-chat/read', { room, messageId: message.id }, 404);
      await api(staff, 'team-chat/typing', { room, active: true }, 404);
      await groupCall(staff, join, 404);
      const heartbeat = { action: 'heartbeat', room, id: start.id, self: peer.self, muted: false, cameraOff: true };
      await groupCall(staff, heartbeat, 404);
      await setMembers(owner, room, [owner.user.id, manager.user.id, staff.user.id], 1);
      const restored = await view(staff, room);
      assert.equal(restored.messages[0].text, message.text);
      assert.equal(restored.messages[1].attachment.name, 'proof.pdf');
      // Re-adding someone never revives their old call seat.
      await groupCall(staff, heartbeat, 409);
    } finally {
      await groupCall(owner, { action: 'leave', room, id: start.id, self: start.self });
    }
  });

  await t.test('General membership changes only affect this studio and can be reversed', async () => {
    const { room } = await view(owner, 'general');
    const other = await api(owner, 'team-chat/channels', { name: 'General fallback' });
    assert.equal(room.restricted, false);
    assert.equal((await view(staff, 'general')).room.canManageMembers, false);
    await setMembers(staff, 'general', [owner.user.id, staff.user.id], room.version, 403);
    await setMembers(manager, 'general', [owner.user.id, manager.user.id], room.version);
    try {
      await view(staff, 'general', 404);
      const directory = await api(staff, 'team-chat');
      assert.equal(directory.room, null);
      assert.ok(!directory.rooms.some(r => r.key === 'general'));
      assert.ok(directory.rooms.some(r => r.key === other.key));
      assert.equal((await view(south, 'general')).room.restricted, false);
    } finally {
      await setMembers(owner, 'general', null, room.version + 1);
    }
    assert.equal((await view(staff, 'general')).room.restricted, false);
  });

  await t.test('simultaneous retries, unread tracking, replies, literal search and own-message controls', async () => {
    const nonce = randomUUID();
    const send = () => post(staff, 'general', 'Meet at gate [2]', { nonce });
    const [a, b] = await Promise.all([send(), send()]);
    const { id } = a.message;
    assert.equal(id, b.message.id);
    assert.equal(a.message.authorId, staff.user.id);
    await post(staff, 'general', 'Different text', { nonce }, 409);
    const inbox = await view(owner, 'general');
    assert.equal(inbox.messages.filter(row => row.id === id).length, 1);
    assert.ok(inbox.rooms.find(row => row.key === 'general').unread);
    await api(owner, 'team-chat/read', { room: 'general', messageId: id });
    assert.ok(!(await view(owner, 'general')).rooms.find(row => row.key === 'general').unread);
    await post(owner, 'general', 'Meet at gate 2', { replyTo: id });
    const thread = await view(staff, 'general');
    assert.equal(thread.messages.at(-1).reply.id, id);
    assert.equal(thread.messages.at(-1).reply.text, 'Meet at gate [2]');
    const result = await api(owner, 'team-chat?room=general&q=' + encodeURIComponent('[2]'));
    assert.deepEqual(result.messages.map(row => row.id), [id]);
    await change(owner, id, { room: 'general', reaction: '👍' });
    await change(owner, id, { room: 'general', pinned: true });
    const pinned = await api(staff, 'team-chat?room=general&filter=pinned');
    assert.deepEqual(pinned.messages.map(row => row.id), [id]);
    assert.deepEqual(pinned.messages[0].reactions, [{ emoji: '👍', mine: false, count: 1 }]);
    await change(chatOnly, id, { room: 'general', text: 'Changed' }, 403);
    await change(staff, id, { room: 'general', text: 'Meet at gate [3]' });
    assert.equal((await view(owner, 'general')).messages.find(row => row.id === id).text, 'Meet at gate [3]');
    const path = 'team-chat/messages/' + id + '?room=general';
    await api(chatOnly, path, undefined, 403, 'DELETE');
    await api(staff, path, undefined, 200, 'DELETE');
    assert.doesNotMatch(JSON.stringify(await view(owner, 'general')), /Meet at gate \[3\]/);
  });

  await t.test('the unread divider counts only visible incoming posts after my own receipt on the latest page', async () => {
    const { key: room } = await api(owner, 'team-chat/channels', { name: 'Unread review' });
    const previous = (await post(staff, room, 'Already read')).message;
    await api(owner, 'team-chat/read', { room, messageId: previous.id });
    const hidden = (await post(staff, room, 'Hidden')).message;
    await change(owner, hidden.id, { room, hidden: true });
    const first = (await post(manager, room, 'First new')).message;
    await change(owner, first.id, { room, pinned: true });
    await post(owner, room, 'My own message');
    const last = (await post(staff, room, 'Second new')).message;
    const mine = await view(owner, room);
    assert.deepEqual(mine.unreadStart, { id: first.id, count: 2, more: false });
    assert.ok(!JSON.stringify(mine).includes(hidden.id));
    for (const suffix of ['q=new', 'filter=pinned', 'before=' + last.id, 'after=' + previous.id]) {
      const filtered = await view(owner, room + '&' + suffix);
      assert.ok(filtered.messages.length);
      assert.equal(filtered.unreadStart, undefined);
    }
    await api(owner, 'team-chat/read', { room, messageId: last.id });
    assert.equal((await view(owner, room)).unreadStart, undefined);
    assert.deepEqual((await view(chatOnly, room)).unreadStart, { id: previous.id, count: 5, more: false });
  });

  await t.test('history stays ordered across new arrivals, edits and deletions', async () => {
    const { key } = await api(owner, 'team-chat/channels', { name: 'Album review' });
    const path = 'team-chat?room=' + key;
    const { message } = await post(staff, key, 'First');
    const second = (await post(staff, key, 'Second')).message;
    const older = path + '&before=' + second.id;
    const newer = path + '&after=' + message.id;
    await post(owner, key, 'Third');
    assert.deepEqual((await api(owner, older)).messages.map(m => m.text), ['First']);
    assert.deepEqual((await api(owner, newer)).messages.map(m => m.text), ['Second', 'Third']);
    await change(staff, message.id, { room: key, text: 'Revised' });
    assert.equal((await api(owner, older)).messages[0].text, 'Revised');
    await api(staff, 'team-chat/messages/' + message.id + '?room=' + key, undefined, 200, 'DELETE');
    assert.equal((await api(owner, older)).messages.length, 0);
    assert.equal((await api(owner, newer)).messages.length, 2);
    await api(owner, newer + '&before=' + second.id, undefined, 400);
    await api(owner, path + '&after=invalid', undefined, 400);
    await api(south, newer, undefined, 404);
  });

  await t.test('direct messages are scoped to both participants, including replies and meeting links', async () => {
    const room = 'dm_' + chatOnly.user.id;
    const meeting = { start: new Date(Date.now() + 86400000).toISOString(), minutes: 30, url: 'https://example.test/private-room' };
    const { message } = await post(staff, room, 'Colour review', { meeting });
    const otherSide = await view(chatOnly, 'dm_' + staff.user.id);
    assert.equal(otherSide.messages.at(-1).id, message.id);
    assert.equal(otherSide.messages.at(-1).meeting.url, meeting.url);
    // The identical peer key resolves to a different one-to-one conversation for the owner.
    for (const other of [owner, manager]) {
      assert.doesNotMatch(JSON.stringify(await view(other, room)), /Colour review|private-room/);
      await change(other, message.id, { room, reaction: '👍' }, 404);
    }
    await change(chatOnly, message.id, { room: 'dm_' + staff.user.id, cancelled: true }, 403);
    const cancelled = await change(staff, message.id, { room, cancelled: true });
    assert.equal(cancelled.message.meeting.cancelled, true);
    assert.equal(cancelled.message.meeting.url, undefined);
    const updated = await api(chatOnly, 'team-chat?filter=meetings&room=dm_' + staff.user.id);
    assert.equal(updated.messages.at(-1).meeting.cancelled, true);
    assert.doesNotMatch(JSON.stringify(updated), /private-room/);
    await view(south, room, 404);
    await view(owner, 'dm_' + [staff.user.id, chatOnly.user.id].sort().join('_'), 404);
    await view(owner, 'dm_' + noChat.user.id, 404);
    await post(staff, 'general', 'Wrong room', { replyTo: message.id }, 404);
    await post(staff, room, 'Invalid link', { meeting: { ...meeting, url: 'http://example.test/insecure' } }, 400);
    await post(staff, room, 'Invalid start', { meeting: { ...meeting, start: 'bad' } }, 400);
    await post(staff, room, '  ', {}, 400);
    await post(staff, room, 'Invalid sender', { authorId: owner.user.id }, 400);
    await post(staff, room, 'Invalid nonce', { nonce: 'bad' }, 400);
  });

  await t.test('emoji reactions replace and toggle per person, stars stay private', async () => {
    const room = 'general';
    const { message } = await post(owner, room, 'Schedule confirmed');
    const react = (who, reaction, status) => change(who, message.id, { room, reaction }, status);
    await Promise.all([react(staff, '👩🏽‍💻'), react(owner, '👩🏽‍💻')]);
    assert.deepEqual((await view(owner, room)).messages.at(-1).reactions, [{ emoji: '👩🏽‍💻', count: 2, mine: true }]);
    assert.equal((await react(owner, '🇮🇳')).message.reactions.length, 2);
    assert.deepEqual((await react(owner, '🇮🇳')).message.reactions, [{ emoji: '👩🏽‍💻', count: 1, mine: false }]);
    await react(owner, '☀️');
    await react(owner, '👀👀', 400);
    await react(owner, 'abc', 400);
    const starred = who => api(who, 'team-chat?room=general&filter=starred');
    const mine = await change(staff, message.id, { room, starred: true });
    assert.equal(mine.message.starred, true);
    assert.equal((await starred(staff)).messages[0].id, message.id);
    assert.equal((await starred(owner)).messages.length, 0);
    assert.equal((await view(owner, room)).messages.at(-1).starred, false);
    await change(staff, message.id, { room, starred: false });
    assert.equal((await starred(staff)).messages.length, 0);
  });

  await t.test('poll validation, retries, concurrent votes, author closure and private voter choices', async () => {
    const room = 'general';
    const poll = { options: ['Morning', 'Evening'], multiple: false };
    const nonce = randomUUID();
    const send = (data, status) => post(staff, room, 'Which time?', { nonce, poll: data }, status);
    for (const options of [['Yes'], ['Yes', ' yes '], ['Yes', 'x'.repeat(101)], Array.from({ length: 11 }, (_, i) => String(i))])
      await send({ ...poll, options }, 400);
    await post(staff, room, 'x'.repeat(201), { poll }, 400);
    const { message } = await send(poll);
    assert.equal(message.kind, 'poll');
    assert.equal((await send(poll)).message.id, message.id);
    await send({ ...poll, multiple: true }, 409);
    await post(staff, room, 'Which time?', { nonce }, 409);
    const vote = (who, vote, status) => change(who, message.id, { room, vote }, status);
    await vote(owner, 2, 400);
    await vote(staff, '1', 400);
    await Promise.all([vote(owner, 0), vote(manager, 0)]);
    const switched = (await vote(owner, 1)).message.poll;
    assert.deepEqual(switched, { multiple: false, closed: false, voters: 2, options: [
      { text: 'Morning', count: 1, mine: false }, { text: 'Evening', count: 1, mine: true },
    ] });
    assert.equal((await vote(owner, 1)).message.poll.voters, 1);
    await change(owner, message.id, { room, closed: true }, 403);
    assert.equal((await change(staff, message.id, { room, closed: true })).message.poll.closed, true);
    await vote(owner, 1, 409);
    const multi = (await post(owner, room, 'When?', { poll: { ...poll, multiple: true } })).message;
    await change(staff, multi.id, { room, vote: 0 });
    const both = (await change(staff, multi.id, { room, vote: 1 })).message.poll;
    assert.equal(both.voters, 1);
    assert.ok(both.options.every(o => o.mine && o.count === 1));
    const polls = await api(owner, 'team-chat?room=general&filter=polls');
    assert.deepEqual(polls.messages.map(m => m.id), [message.id, multi.id]);
    assert.ok(polls.messages.at(-1).poll.options.every(o => !o.mine));
    await post(owner, room, undefined, { forward: { room, id: multi.id } }, 400);
  });

  await t.test('DM receipts, scoped forwarding, hidden previews and reply references', async () => {
    const room = 'dm_' + manager.user.id;
    const reverse = 'dm_' + staff.user.id;
    const { message } = await post(staff, room, 'Check this list');
    assert.equal(message.seen, false);
    const incoming = await view(manager, reverse);
    assert.deepEqual(incoming.unreadStart, { id: message.id, count: 1, more: false });
    assert.equal((await view(staff, room)).unreadStart, undefined);
    assert.equal(incoming.messages.at(-1).seen, undefined);
    assert.equal(incoming.room.preview, message.text);
    assert.equal(incoming.room.updatedAt, message.createdAt);
    await api(manager, 'team-chat/read', { room: reverse, messageId: message.id });
    assert.equal((await view(staff, room)).messages.at(-1).seen, true);
    const forward = { room: reverse, id: message.id };
    await post(owner, 'general', undefined, { forward }, 404);
    await post(south, 'general', undefined, { forward }, 404);
    await post(manager, 'general', 'Forged', { forward }, 400);
    const copy = (await post(manager, 'general', undefined, { forward })).message;
    assert.equal(copy.forwarded, true);
    assert.equal(copy.authorId, manager.user.id);
    assert.equal(copy.text, message.text);
    assert.ok(!JSON.stringify(copy).includes(staff.user.id));
    await change(manager, copy.id, { room: 'general', text: 'Different' }, 400);
    const reply = (await post(staff, room, 'A reply', { replyTo: message.id })).message;
    await change(manager, reply.id, { room: reverse, hidden: true });
    assert.equal((await view(manager, reverse)).room.preview, message.text);
    assert.equal((await view(staff, room)).room.preview, reply.text);
    await change(manager, message.id, { room: reverse, hidden: true });
    const empty = await view(manager, reverse);
    assert.equal(empty.room.preview, '');
    assert.equal(empty.room.unread, false);
    assert.equal(empty.messages.length, 0);
    await post(manager, 'general', undefined, { forward }, 404);
    await post(manager, reverse, 'Hidden', { replyTo: message.id }, 404);
    await change(manager, message.id, { room: reverse, starred: true }, 404);
    await post(staff, room, 'Another reply', { replyTo: message.id });
    assert.deepEqual((await view(manager, reverse)).messages[0].reply, { text: 'Message removed' });
  });

  await t.test('delete conversation hides only my history through the confirmed message, even on retry', async () => {
    const { key: room } = await api(owner, 'team-chat/channels', { name: 'Proof selection' });
    const nonce = randomUUID();
    const first = (await post(staff, room, 'Draft proofs', { nonce })).message;
    await change(owner, first.id, { room, pinned: true });
    await change(staff, first.id, { room, starred: true });
    // The oldest pinned item must disappear even though it is on a previous page.
    for (let i = 1; i <= 49; i++) await post(owner, room, 'Print ' + i);
    const boundary = (await post(owner, room, 'Send to print')).message;
    const opened = await view(staff, room);
    assert.ok(opened.hasMore);
    assert.deepEqual((await view(manager, room)).unreadStart, { id: opened.messages[0].id, count: 50, more: true });
    await api(manager, 'team-chat/read', { room, messageId: first.id });
    assert.deepEqual((await view(manager, room)).unreadStart, { id: opened.messages[0].id, count: 50, more: false });
    const confirmed = opened.room.latest;
    assert.equal(confirmed, boundary.id);

    // Simulate a reply arriving while the confirmation dialog is open.
    const later = (await post(manager, room, 'Please wait', { replyTo: first.id })).message;
    await clearChat(staff, room, confirmed);
    await clearChat(staff, room, confirmed);
    const mine = await view(staff, room);
    assert.deepEqual(mine.messages.map(m => m.id), [later.id]);
    assert.deepEqual(mine.unreadStart, { id: later.id, count: 1, more: false });
    assert.deepEqual((await view(staff, room + '&after=' + first.id)).messages.map(m => m.id), [later.id]);
    assert.deepEqual(mine.messages[0].reply, { text: 'Message removed' });
    const reacted = await change(staff, later.id, { room, reaction: '👍' });
    assert.deepEqual(reacted.message.reply, { text: 'Message removed' });
    assert.equal(mine.room.preview, later.text);
    assert.ok(mine.room.unread && !mine.room.cleared);
    for (const filter of ['q=proofs', 'filter=starred', 'filter=pinned', 'before=' + later.id])
      assert.deepEqual((await view(staff, room + '&' + filter)).messages, []);
    await post(staff, room, first.text, { nonce }, 404);
    await api(staff, 'team-chat/messages/' + first.id + '?room=' + room, undefined, 404, 'DELETE');
    await post(staff, room, 'Reply', { replyTo: first.id }, 404);
    await post(staff, 'general', undefined, { forward: { room, id: first.id } }, 404);
    await change(staff, first.id, { room, reaction: '👍' }, 404);
    const theirs = await view(owner, room);
    assert.deepEqual(theirs.messages.slice(-2).map(m => m.id), [boundary.id, later.id]);
    assert.equal(theirs.messages.at(-1).reply.text, first.text);
    assert.equal((await view(owner, room + '&filter=pinned')).messages[0].id, first.id);
  });

  await t.test('delete conversation validates chat permissions, studio, peer and boundary before hiding anything', async () => {
    const room = 'dm_' + owner.user.id;
    const reverse = 'dm_' + manager.user.id;
    const { message } = await post(owner, reverse, 'Private schedule');
    const unrelated = (await post(manager, 'general', 'Shared schedule')).message;
    await clearChat(null, room, message.id, 401);
    await clearChat(noChat, room, message.id, 403);
    await clearChat(south, 'general', unrelated.id, 404);
    await clearChat(staff, room, message.id, 404);
    await clearChat(manager, room, unrelated.id, 404);
    await clearChat(manager, 'ch_' + manager.user.id, message.id, 404);
    await clearChat(manager, room, 'invalid', 400);
    await clearChat(manager, room, message.id + '&userId=' + owner.user.id, 400);
    await api(manager, 'team-chat/conversation?room=' + room, undefined, 400, 'DELETE');
    assert.equal((await view(manager, room)).room.latest, message.id);

    await api(manager, 'team-chat/preferences', { room, muted: true }, 200, 'PATCH');
    await clearChat(manager, room, message.id);
    const mine = await view(manager, room);
    assert.deepEqual(mine.messages, []);
    assert.ok(mine.room.cleared && mine.room.muted && !mine.room.unread);
    assert.equal(mine.room.latest, '');
    assert.equal(mine.room.preview, '');
    const inbox = await view(manager, 'general');
    assert.equal(inbox.room.latest, unrelated.id);
    assert.doesNotMatch(JSON.stringify(inbox.rooms), /Private schedule/);
    const theirs = await view(owner, reverse);
    assert.ok(!theirs.room.cleared && !theirs.room.muted);
    assert.equal(theirs.room.preview, message.text);
    assert.equal(theirs.messages[0].seen, false, 'clearing a DM must not send a read receipt');
    const next = await post(owner, reverse, 'Updated schedule');
    const reopened = await view(manager, room);
    assert.ok(!reopened.room.cleared && reopened.room.unread);
    assert.deepEqual(reopened.messages.map(m => m.id), [next.message.id]);
    await change(manager, next.message.id, { room, hidden: true });
    // The preview fallback must not resurrect pre-deletion messages.
    assert.equal((await view(manager, room)).room.preview, '');
  });

  await t.test('room preferences and ephemeral typing are private to the member and conversation', async () => {
    const room = 'general';
    const prefer = (who, body, status) => api(who, 'team-chat/preferences', body, status, 'PATCH');
    await prefer(staff, { room, favorite: true });
    await prefer(staff, { room, muted: true });
    await prefer(staff, { room, archived: true });
    const mine = (await view(staff, room)).room;
    const other = (await view(manager, room)).room;
    assert.ok(mine.favorite && mine.muted && mine.archived);
    assert.ok(!other.favorite && !other.muted && !other.archived);
    const dm = 'dm_' + owner.user.id;
    await prefer(staff, { room: dm, favorite: true });
    assert.equal((await view(staff, room)).rooms.find(r => r.key === dm).favorite, true);
    await prefer(noChat, { room, favorite: true }, 403);
    await prefer(staff, { room, favorite: true, muted: false }, 400);
    await api(staff, 'team-chat/typing', { room, active: true });
    assert.deepEqual((await view(owner, room)).typing, ['Crew']);
    assert.deepEqual((await view(staff, room)).typing, []);
    assert.deepEqual((await view(south, room)).typing, []);
    await api(staff, 'team-chat/typing', { room: dm, active: true });
    const peer = 'dm_' + staff.user.id;
    assert.deepEqual((await view(owner, peer)).typing, ['Crew']);
    assert.deepEqual((await view(manager, peer)).typing, []);
    assert.deepEqual((await view(owner, room)).typing, []);
    await api(staff, 'team-chat/typing', { room: dm, active: false });
    assert.deepEqual((await view(owner, peer)).typing, []);
    await api(noChat, 'team-chat/typing', { room, active: true }, 403);
  });

  await t.test('project messages and assignments respect both permissions and current studio', async () => {
    const contact = await api(owner, 'contacts', { firstName: 'Client', email: 'client@example.test' }, 201);
    const project = await api(owner, 'studio-projects', { name: 'Private shoot', contactId: contact._id }, 201);
    const room = 'project_' + project._id;
    const path = 'team-chat/projects/' + project._id;
    await setMembers(owner, room, [owner.user.id], 0, 404);
    const assign = (actor, assignees, status) => api(actor, path, { assignees }, status, 'PATCH');
    await api(staff, 'team-chat/preferences', { room, favorite: true }, 200, 'PATCH');
    assert.equal((await view(staff, 'general')).rooms.find(r => r.key === room).favorite, true);
    assert.ok(!(await view(owner, 'general')).rooms.some(r => r.key === room));
    await api(chatOnly, 'team-chat/preferences', { room, favorite: true }, 403, 'PATCH');
    await api(chatOnly, 'team-chat/typing', { room, active: true }, 403);
    await post(staff, room, 'Lighting plan');
    assert.equal((await view(manager, room)).messages.at(-1).text, 'Lighting plan');
    await view(chatOnly, room, 403);
    await post(chatOnly, room, 'No access', {}, 403);
    await post(owner, room, 'Private request', { task: { assigneeId: chatOnly.user.id } }, 400);
    await api(chatOnly, path, undefined, 403);
    await api(chatOnly, 'team-chat/projects', undefined, 403);
    const matches = await api(manager, 'team-chat/projects?q=Private');
    assert.deepEqual(matches.projects, [{ id: project._id, name: project.name }]);
    await view(south, room, 404);
    await api(south, path, undefined, 404);
    await assign(staff, [staff.user.id], 403);
    assert.equal((await api(staff, path)).canAssign, false);
    assert.equal((await api(owner, path)).canAssign, true);
    await assign(owner, [chatOnly.user.id], 400);
    await assign(owner, [south.user.id], 400);
    await assign(owner, [staff.user.id]);
    await assign(owner, [staff.user.id]);
    const assignments = (await view(staff, room)).messages.filter(row => row.kind === 'assignment');
    assert.equal(assignments.length, 1);
    await change(owner, assignments[0].id, { room, text: 'Rewrite' }, 403);
    assert.deepEqual((await api(manager, path)).assignees.map(person => person.id), [staff.user.id]);
    assert.deepEqual((await view(staff, room)).room.assignees.map(person => person.id), [staff.user.id]);
    assert.doesNotMatch(JSON.stringify(await view(chatOnly, 'general')), /Private shoot|Lighting plan/);
    assert.doesNotMatch(JSON.stringify(await view(south, 'general')), /Private shoot|Lighting plan/);
    await clearChat(chatOnly, room, assignments[0].id, 403);
    await clearChat(staff, room, assignments[0].id);
    const cleared = await view(staff, room);
    assert.deepEqual(cleared.messages, []);
    assert.deepEqual(cleared.room.assignees.map(person => person.id), [staff.user.id]);
    assert.equal((await view(manager, room)).messages.at(-1).id, assignments[0].id);
    await assign(manager, []);
    assert.deepEqual((await api(owner, path)).assignees, []);
  });

  await t.test('background alerts contain only authorized room metadata and preserve unread state', async () => {
    const path = 'team-chat/alerts';
    await api(null, path, undefined, 401);
    await api(noChat, path, undefined, 403);
    const { key } = await api(owner, 'team-chat/channels', {
      name: 'Private alerts', memberIds: [owner.user.id, staff.user.id],
    });
    const { message } = await post(owner, key, 'Private post contents');
    await api(staff, 'team-chat/preferences', { room: key, muted: true }, 200, 'PATCH');
    await api(staff, 'team-chat/preferences', { room: key, archived: true }, 200, 'PATCH');
    const before = Date.now();
    const feed = await api(staff, path);
    assert.deepEqual(Object.keys(feed).sort(), ['call', 'me', 'rooms', 'serverTime']);
    assert.equal(feed.me, staff.user.id);
    assert.deepEqual(feed.call, { id: null });
    assert.ok(Number.isSafeInteger(feed.serverTime) && feed.serverTime >= before && feed.serverTime <= Date.now());
    for (const room of feed.rooms) {
      assert.deepEqual(Object.keys(room).sort(), ['archived', 'key', 'latest', 'muted', 'unread', 'updatedAt']);
    }
    assert.doesNotMatch(JSON.stringify(feed), /Private alerts|Private post contents|Crew|Owner|@example\.test/);
    const current = await view(staff, key);
    assert.ok(Number.isSafeInteger(current.serverTime) && current.serverTime >= feed.serverTime);
    assert.ok(current.room.unread);
    assert.deepEqual(feed.rooms.find(r => r.key === key), {
      key, latest: message.id, updatedAt: current.room.updatedAt, muted: true, archived: true, unread: true,
    });
    assert.equal((await api(owner, path)).rooms.find(r => r.key === key).unread, false);
    for (const actor of [manager, chatOnly, south]) {
      const denied = await api(actor, path + '?room=' + key);
      assert.ok(!denied.rooms.some(r => r.key === key || r.latest === message.id));
    }
    // Both rooms need a fallback in one request. The DM has no visible
    // history after clearing. The channel's previous post is still visible.
    const direct = 'dm_' + owner.user.id;
    const reverse = 'dm_' + staff.user.id;
    const prior = await post(owner, reverse, 'Before clearing');
    await clearChat(staff, direct, prior.message.id);
    for (const [sendTo, hideIn] of [[reverse, direct], [key, key]]) {
      const last = await post(owner, sendTo, 'Hidden latest post');
      await change(staff, last.message.id, { room: hideIn, hidden: true });
    }
    const fallback = await api(staff, path);
    assert.equal(fallback.rooms.find(r => r.key === direct).latest, '');
    assert.deepEqual(fallback.rooms.find(r => r.key === key), feed.rooms.find(r => r.key === key));
    assert.equal((await view(staff, key)).room.preview, message.text);
    assert.equal((await view(owner, key)).room.preview, 'Hidden latest post');
    assert.ok(!(await api(south, path)).rooms.some(r => r.key === key));
  });

  await t.test('only an incoming unanswered call exposes the original ring deadline in both feeds', async () => {
    const path = 'team-chat/alerts';
    const before = Date.now();
    const { id } = await api(owner, 'team-chat/calls', { action: 'ring', room: 'dm_' + staff.user.id, kind: 'video' });
    const latestDeadline = Date.now() + 40000;
    try {
      const { call, serverTime } = await api(staff, path);
      assert.ok(Number.isSafeInteger(call.expiresAt) && call.expiresAt >= before + 40000 &&
        call.expiresAt <= latestDeadline && call.expiresAt > serverTime);
      assert.deepEqual(call, { id, phase: 'ringing', incoming: true, kind: 'video',
        peer: { id: owner.user.id, name: 'Owner' }, expiresAt: call.expiresAt });
      assert.deepEqual((await view(staff, 'general')).call, call);
      assert.equal((await api(owner, path)).call.expiresAt, undefined);
      for (const actor of [manager, south]) assert.deepEqual((await api(actor, path)).call, { id: null });
      await api(staff, 'team-chat/calls', { action: 'accept', id });
      const answered = await api(staff, path);
      assert.equal(answered.call.phase, 'joining');
      assert.equal(answered.call.expiresAt, undefined);
    } finally {
      await api(owner, 'team-chat/calls', { action: 'end', id });
    }
    assert.deepEqual((await api(staff, path)).call, { id: null });
  });

  await t.test('group calls are discoverable only by authorized studio members without exposing signaling', async () => {
    const room = 'general';
    const start = { action: 'start', room, kind: 'voice' };
    await groupCall(null, start, 401);
    await groupCall(noChat, start, 403);
    await groupCall(owner, { ...start, room: 'dm_' + staff.user.id }, 400);
    await groupCall(owner, { ...start, kind: 'other' }, 400);
    await groupCall(staff, { ...start, userId: owner.user.id }, 400);
    const before = Date.now();
    const a = await groupCall(owner, start);
    const after = Date.now();
    assert.deepEqual(a.peers, []);
    assert.ok(a.id && a.self);
    const join = { action: 'join', room, id: a.id };
    await groupCall(manager, start, 409);
    await groupCall(south, join, 409);
    assert.ok(!(await view(south, room)).room.groupCall);
    const b = await groupCall(staff, join);
    assert.equal(b.peers[0].key, a.self);
    assert.equal(b.peers[0].id, owner.user.id);
    const c = await groupCall(manager, join);
    const inbox = await view(chatOnly, room);
    const { startedAt } = inbox.room.groupCall;
    assert.ok(Number.isSafeInteger(startedAt) && startedAt >= before && startedAt <= after);
    const summary = { id: a.id, kind: 'voice', count: 3, limit: 12, startedAt, joined: false };
    const alerts = async who => (await api(who, 'team-chat/alerts')).rooms.find(r => r.key === room).groupCall;
    assert.deepEqual(await alerts(chatOnly), summary);
    assert.deepEqual(await alerts(owner), { ...summary, joined: true });
    assert.deepEqual(await alerts(staff), { ...summary, joined: true });
    assert.equal(await alerts(south), undefined);
    assert.equal(inbox.groupCallLimit, summary.limit);
    assert.deepEqual(inbox.room.groupCall, summary);
    assert.deepEqual(inbox.rooms.find(r => r.key === room).groupCall, summary);
    assert.ok(inbox.rooms.every(r => r.key === room || !r.groupCall));
    for (const p of [a, b, c]) assert.ok(!JSON.stringify(inbox).includes(p.self));
    const leave = self => ({ action: 'leave', id: a.id, self, room });
    await groupCall(chatOnly, leave(a.self), 409);
    await groupCall(owner, leave(a.self));
    assert.deepEqual(await alerts(owner), { ...summary, count: 2 });
    assert.equal((await view(staff, room)).room.groupCall.count, 2);
    await groupCall(staff, leave(b.self));
    await groupCall(manager, leave(c.self));
    assert.ok(!(await view(owner, room)).room.groupCall);
    await groupCall(manager, join, 409);
  });

  await t.test('channel and project calls stay scoped to eligible rooms, even before the first message', async () => {
    const { key: channel } = await api(owner, 'team-chat/channels', { name: 'Sound check' });
    const contact = await api(owner, 'contacts', { firstName: 'Shoot', email: 'shoot@example.test' }, 201);
    const project = await api(owner, 'studio-projects', { name: 'Call review', contactId: contact._id }, 201);
    const room = 'project_' + project._id;
    const start = { action: 'start', room, kind: 'video' };
    const call = await groupCall(owner, start);
    const other = await groupCall(chatOnly, { ...start, room: channel });
    const join = { action: 'join', room, id: call.id };
    const directory = await view(manager, 'general');
    assert.equal(directory.rooms.find(r => r.key === room).groupCall.id, call.id);
    assert.equal(directory.rooms.find(r => r.key === channel).groupCall.id, other.id);
    const feed = await api(manager, 'team-chat/alerts');
    assert.deepEqual(feed.rooms.find(r => r.key === room).groupCall, directory.rooms.find(r => r.key === room).groupCall);
    assert.ok(!(await api(chatOnly, 'team-chat/alerts')).rooms.some(r => r.key === room));
    assert.ok(!(await api(south, 'team-chat/alerts')).rooms.some(r => r.key === room));
    const restricted = await view(chatOnly, channel);
    assert.equal(restricted.room.groupCall.id, other.id);
    assert.ok(!JSON.stringify(restricted).includes(call.id));
    await groupCall(chatOnly, join, 403);
    await groupCall(south, join, 404);
    await groupCall(staff, { ...join, room: channel }, 409);
    const peer = await groupCall(staff, join);
    assert.equal(peer.peers[0].id, owner.user.id);
    await groupCall(staff, { action: 'leave', room, id: call.id, self: peer.self });
    await groupCall(owner, { action: 'leave', room, id: call.id, self: call.self });
    await groupCall(chatOnly, { action: 'leave', room: channel, id: other.id, self: other.self });
    assert.ok(!(await view(manager, 'general')).rooms.some(r => r.key === room));
  });

  await t.test('stickers and team contacts accept only known choices from the current studio', async () => {
    const room = 'general';
    const nonce = randomUUID();
    const sticker = (await post(staff, room, undefined, { sticker: 'Love it', nonce })).message;
    assert.equal(sticker.kind, 'sticker');
    assert.equal(sticker.text, 'Love it');
    await post(staff, room, undefined, { sticker: 'Great shot', nonce }, 409);
    await post(staff, room, undefined, { sticker: 'custom' }, 400);
    await post(staff, room, 'spoof', { sticker: 'Love it' }, 400);
    await change(staff, sticker.id, { room, text: 'spoof' }, 400);
    await post(staff, room, undefined, { teammateId: noChat.user.id }, 404);
    await post(staff, room, undefined, { teammateId: south.user.id }, 404);
    await post(staff, room, undefined, { teammateId: manager.user.id, sticker: 'Love it' }, 400);
    const card = (await post(owner, room, undefined, { teammateId: staff.user.id })).message;
    assert.deepEqual(card.contact, { id: staff.user.id, name: 'Crew' });
    assert.equal((await view(chatOnly, room)).messages.at(-1).contact.id, staff.user.id);
    await post(chatOnly, room, undefined, { forward: { room, id: card.id } }, 400);
    await api(owner, 'team-chat/messages/' + sticker.id + '?room=general', undefined, 403, 'DELETE');
    await api(staff, 'team-chat/messages/' + sticker.id + '?room=general', undefined, 200, 'DELETE');
  });

  const supervisor = await member('Supervisor', ['teamChat', 'production'], 'admin');
  const artist = await member('Artist', ['teamChat', 'production']);
  const assign = (actor, room, assigneeId, status = 200) =>
    post(actor, room, 'Review footage', { task: { assigneeId } }, status);
  const board = actor => api(actor, 'tasks');
  const edit = (actor, id, patch, status) => api(actor, 'tasks/' + id, patch, status, 'PATCH');

  await t.test('assignments require both management role and Tasks access, with an eligible recipient in the room', async () => {
    for (const actor of [owner, supervisor]) assert.equal((await view(actor, 'general')).canAssignTask, true);
    for (const actor of [artist, manager, chatOnly]) {
      assert.equal((await view(actor, 'general')).canAssignTask, false);
      await assign(actor, 'general', staff.user.id, 403);
    }
    await assign(noChat, 'general', staff.user.id, 403);
    await api(chatOnly, 'tasks', undefined, 403);
    for (const id of [owner.user.id, south.user.id, noChat.user.id, 'invalid', null, { id: artist.user.id }])
      await assign(owner, 'general', id, 400);
    await assign(owner, 'dm_' + artist.user.id, staff.user.id, 400);
    const { key } = await api(owner, 'team-chat/channels', {
      name: 'Task access', memberIds: [owner.user.id, staff.user.id],
    });
    await assign(owner, key, artist.user.id, 404);
    await assign(supervisor, key, staff.user.id, 404);
    assert.deepEqual((await view(owner, key)).messages, []);
    assert.deepEqual(await board(owner), []);
  });

  await t.test('chat tasks validate calendar dates, titles and fields before writing', async () => {
    const task = { assigneeId: artist.user.id };
    for (const dueDate of ['2027-02-29', '2027-04-31', '2026-12-22T10:00:00Z', '', 123, null])
      await post(owner, 'general', 'Edit film', { task: { ...task, dueDate } }, 400);
    for (const field of [{ assignedBy: staff.user.id }, { name: 'Override' }, { clientVisible: true }, { taskId: south.user.id }])
      await post(owner, 'general', 'Edit film', { task: { ...task, ...field } }, 400);
    await post(owner, 'general', 'Edit film', { task, poll: { options: ['A', 'B'] } }, 400);
    for (const title of [' ', 'a'.repeat(201)]) await post(owner, 'general', title, { task }, 400);
    assert.deepEqual(await board(owner), []);
    assert.deepEqual((await api(owner, 'team-chat?room=general&filter=tasks')).messages, []);
  });

  await t.test('simultaneous direct assignments create one internal task and one card for that studio', async () => {
    const room = 'dm_' + artist.user.id;
    const task = { assigneeId: artist.user.id, dueDate: '2028-02-29' };
    const nonce = randomUUID();
    const send = () => post(owner, room, 'Colour grade', { task, nonce });
    const [{ message }, retry] = await Promise.all([send(), send()]);
    assert.equal(retry.message.id, message.id);
    assert.equal(message.kind, 'task');
    const id = message.task.editId;
    assert.match(id, /^[a-f0-9]{24}$/);
    assert.deepEqual(message.task, { ...task, name: 'Artist', status: 'pending', editId: id });
    await post(owner, room, 'Colour grade', { nonce, task: { ...task, dueDate: '2028-03-01' } }, 409);
    await post(owner, room, 'Different title', { nonce, task }, 409);
    await post(owner, room, 'Colour grade', { nonce }, 409);
    const inbox = await api(artist, 'team-chat?room=dm_' + owner.user.id + '&filter=tasks');
    assert.deepEqual(inbox.messages.map(m => m.task), [message.task]);
    const tasks = await board(artist);
    assert.equal(tasks.length, 1);
    const [saved] = tasks;
    assert.equal(saved._id, id);
    assert.equal(saved.title, 'Colour grade');
    assert.equal(saved.clientVisible, false);
    assert.equal(saved.lead, null);
    assert.equal(saved.assignee, undefined, 'crew fields remain hidden');
    assert.equal(saved.dueDate.slice(0, 10), task.dueDate);
    assert.deepEqual(saved.chatAssignment, { assigneeId: artist.user.id, assignedBy: owner.user.id, name: 'Artist' });
    assert.deepEqual(await board(south), []);
    await edit(south, id, { status: 'completed' }, 404);
    await edit(chatOnly, id, { status: 'completed' }, 403);
    await edit(owner, id, { chatAssignment: null }, 400);
    await edit(owner, id, { 'chatAssignment.assigneeId': staff.user.id }, 400);
    const reassignment = await edit(owner, id, { assignee: staff.user.id }, 400);
    assert.match(reassignment.error, /workspace teammate/);
    await edit(owner, id, { clientVisible: true, lead: staff.user.id }, 400);
    await change(owner, message.id, { room, text: 'Edited in chat' }, 400);
    const done = await edit(artist, id, { status: 'completed' });
    assert.deepEqual(done.chatAssignment, saved.chatAssignment);
    assert.equal((await send()).message.task.status, 'completed');
    assert.equal((await view(owner, room)).messages.at(-1).task.status, 'completed');
    assert.equal((await board(owner)).length, 1);
  });

  await t.test('admin group assignments tag one member, preserve the shared title and expose only permitted actions', async () => {
    const { key: room } = await api(owner, 'team-chat/channels', {
      name: 'Review group', memberIds: [owner.user.id, supervisor.user.id, artist.user.id, chatOnly.user.id],
    });
    const nonce = randomUUID();
    const send = (actor, status) => post(supervisor, room, 'Select frames', { nonce, task: { assigneeId: actor.user.id } }, status);
    const { message } = await send(chatOnly);
    const id = message.task.editId;
    assert.ok(id);
    await send(artist, 409);
    assert.equal((await board(owner)).filter(task => task.title === 'Select frames').length, 1);
    const updated = await edit(supervisor, id, { title: 'Private revision', productionStage: 'Delivered' });
    assert.equal(updated.chatAssignment.assignedBy, supervisor.user.id);
    assert.equal(updated.status, 'completed');
    for (const actor of [chatOnly, artist]) {
      const [card] = (await view(actor, room)).messages;
      assert.equal(card.text, 'Select frames');
      assert.deepEqual(card.task, { name: 'Editor', assigneeId: chatOnly.user.id, status: 'completed' });
      assert.doesNotMatch(JSON.stringify(card), /Private revision/);
    }
    const starred = await change(owner, message.id, { room, starred: true });
    assert.equal(starred.message.task.editId, id);
    await api(owner, 'tasks/' + id, undefined, 200, 'DELETE');
    const unavailable = (await view(supervisor, room)).messages[0].task;
    assert.equal(unavailable.status, 'unavailable');
    assert.equal(unavailable.editId, undefined);
    assert.equal((await send(chatOnly)).message.task.status, 'unavailable');
    assert.ok(!(await board(owner)).some(task => task._id === id));
  });

  await t.test('failure to persist the card rolls back the task and the same submission can be retried', async check => {
    const { Post } = require('../models/TeamChat');
    const model = runInWorkspace(workspace, () => Post.db.models.TeamPost);
    const nonce = randomUUID();
    const { key } = await api(owner, 'team-chat/channels', { name: 'Assignment retries' });
    const send = status => post(owner, key, 'Reshoot', { nonce, task: { assigneeId: artist.user.id } }, status);
    check.mock.method(console, 'error', () => {});
    const create = check.mock.method(model, 'create', async () => { throw new Error('Simulated post failure'); }, { times: 1 });
    await send(503);
    assert.equal(create.mock.callCount(), 1);
    assert.ok(!(await board(owner)).some(task => task.title === 'Reshoot'));
    const { message } = await send(200);
    assert.deepEqual((await board(owner)).filter(task => task.title === 'Reshoot').map(task => task._id), [message.task.editId]);
  });

  await t.test('frozen and removed members cannot write with a previously valid session', async () => {
    await api(staff, 'team-chat/typing', { room: 'general', active: true });
    const call = await groupCall(staff, { action: 'start', room: 'general', kind: 'voice' });
    const joined = await groupCall(owner, { action: 'join', room: 'general', id: call.id });
    assert.equal(joined.peers[0].id, staff.user.id);
    const heartbeat = { action: 'heartbeat', room: 'general', id: call.id, self: call.self, muted: false, cameraOff: true };
    await Account.updateOne({ _id: staff.user.accountId }, { $set: { frozen: true } });
    await assign(owner, 'general', staff.user.id, 400);
    await post(staff, 'general', 'Frozen', {}, 403);
    await groupCall(staff, heartbeat, 403);
    assert.deepEqual((await groupCall(owner, { ...heartbeat, self: joined.self })).peers, []);
    const directory = await view(owner, 'general');
    assert.equal(directory.room.groupCall.count, 1);
    assert.doesNotMatch(JSON.stringify(directory.members), /frozen/i);
    await groupCall(owner, { action: 'leave', room: 'general', id: call.id, self: joined.self });
    assert.ok(!(await view(owner, 'general')).room.groupCall);
    await Membership.updateOne({ workspaceId: workspace._id, localUserId: staff.user.id }, { $set: { state: 'removed' } });
    await assign(owner, 'general', staff.user.id, 400);
    await view(staff, 'general', 401);
    await groupCall(staff, heartbeat, 401);
    await view(chatOnly, 'dm_' + staff.user.id, 404);
    const summary = await view(owner, 'general');
    assert.ok(!summary.room.groupCall);
    assert.deepEqual(summary.typing, []);
    assert.equal(summary.messages.at(-1).kind, 'contact');
    assert.equal(summary.messages.at(-1).contact, undefined);
    await api(staff, 'team-chat/typing', { room: 'general', active: true }, 401);
    assert.ok(!summary.members.some(m => m.id === staff.user.id));
    assert.doesNotMatch(JSON.stringify(summary), /Frozen/);
  });
});
