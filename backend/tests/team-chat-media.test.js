const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const express = require('express');

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const pdf = Buffer.from('%PDF-1.4\n% test fixture\n%%EOF');
const maxBytes = 8 * 1024 * 1024;
const binary = str => Buffer.from(str, 'latin1');
// Only the signature and track headers are relevant for these transport tests.
function mp4(track) {
  return binary('\x00\x00\x00\x10ftypisom0000\x00\x00\x00\x18moovhdlr00000000' + track + '\x00\x00\x00\x08mdat');
}

test('private team attachments through the authenticated HTTP router', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires an isolated local replica set',
}, async t => {
  await require('./platformRegistry').startRegistry(t);
  Object.assign(process.env, { SAAS_ENABLED: 'true', JWT_SECRET: randomUUID(), FRONTEND_URL: 'https://example.test' });
  require('../saas/tenantModels').installTenantModels();
  const gate = require('../services/studioArchiveGate');
  gate.installWriteFence(require('mongoose'));
  const { Account, Membership, Workspace } = require('../saas/models');
  const { issueSession, provisionWorkspace, localMember } = require('../saas/service');
  const { runInWorkspace } = require('../saas/tenantContext');
  const { Post } = require('../models/TeamChat');
  const app = express();
  app.use(express.json(), require('../saas/access').createWorkspaceMiddleware(), gate.middleware());
  app.use('/api/team-chat', require('../middleware/auth'), require('../middleware/requireAdmin'),
    require('../middleware/requireTeamChat'), require('../routes/teamChatRoutes'));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const person = firstName => Account.create({ firstName, email: firstName + '@example.test', passwordHash: randomUUID() });
  const account = await person('Owner');
  async function studio(name) {
    const { workspace, membership } = await provisionWorkspace(account, name);
    const active = await Workspace.findByIdAndUpdate(workspace._id, {
      $set: { planId: 'scale', seatLimit: 20, subscriptionStatus: 'active' }, $unset: { setupStep: 1 },
    }, { returnDocument: 'after' });
    return { workspace: active, session: await issueSession(account, active, membership, { headers: {} }) };
  }
  const { workspace, session: owner } = await studio('North');
  const { session: other } = await studio('South');
  async function member(name, moduleAccess) {
    const user = await person(name);
    const local = await localMember(workspace, user, 'staff');
    await runInWorkspace(workspace, () => gate.withShared(() =>
      require('../models/User').updateOne({ _id: local._id }, { $set: { moduleAccess } })));
    const membership = await Membership.create({
      workspaceId: workspace._id, accountId: user._id, localUserId: local._id, role: 'staff',
    });
    return issueSession(user, workspace, membership, { headers: {} });
  }
  const staff = await member('Crew', ['teamChat']);
  const peer = await member('Peer', ['teamChat']);
  const excluded = await member('Excluded', ['projects']);
  async function request(actor, path, body, status = 200, method = body ? 'POST' : 'GET') {
    const headers = actor ? { authorization: 'Bearer ' + actor.token } : {};
    if (body && !(body instanceof FormData)) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/team-chat/' + path, { method, headers, body });
    if (res.status !== status) assert.fail([method, path, res.status, status, (await res.text()).slice(0, 120)].join(' '));
    if (res.ok) assert.match(res.headers.get('cache-control') || '', /private, no-store/);
    return res.headers.get('content-type')?.includes('application/json') ? res.json() : res;
  }
  function form(fields = {}, bytes = png, type = 'image/png', name = 'test.png') {
    const data = new FormData();
    for (const [key, value] of Object.entries({ room: 'general', nonce: randomUUID(), ...fields })) data.set(key, value);
    data.set('file', new Blob([bytes], { type }), name);
    return data;
  }
  const get = (actor, id, room = 'general', status) => request(actor, 'messages/' + id + '/file?room=' + room, null, status);
  const read = id => runInWorkspace(workspace, () => Post.findById(id).lean().exec());
  const count = () => runInWorkspace(workspace, () => Post.countDocuments().exec());

  await t.test('same nonce retries atomically, no binary in metadata and no plaintext collisions', async () => {
    const fields = { nonce: randomUUID(), text: ' Test proof ' };
    const send = () => request(staff, 'attachments', form(fields, png, 'image/png', 'albums/ಕನ್ನಡ.png'));
    const [{ message: first }, { message: retry }] = await Promise.all([send(), send()]);
    assert.equal(first.id, retry.id);
    assert.equal(await count(), 1);
    assert.deepEqual(first.attachment, { mime: 'image/png', size: png.length, kind: 'image', name: 'ಕನ್ನಡ.png' });
    assert.equal(first.text, 'Test proof');
    assert.equal((await read(first.id)).attachmentBytes, undefined);
    const history = await request(owner, '?room=general&filter=media');
    assert.deepEqual(history.messages[0].attachment, first.attachment);
    assert.doesNotMatch(JSON.stringify([first, history]), /attachmentBytes|iVBORw0|\bBuffer\b|data:image/);
    const file = await get(owner, first.id);
    assert.equal(file.headers.get('content-type'), 'image/png');
    assert.match(file.headers.get('content-disposition'), /^inline; filename\*=UTF-8''%/);
    assert.equal(file.headers.get('x-content-type-options'), 'nosniff');
    assert.match(file.headers.get('content-security-policy'), /sandbox/);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), png);
    const different = Buffer.from(png);
    different[34] ^= 1;
    await request(staff, 'attachments', form(fields, different, 'image/png', 'ಕನ್ನಡ.png'), 409);
    await request(staff, 'messages', { ...fields, room: 'general' }, 409);
    const plain = { room: 'general', nonce: randomUUID(), text: 'No file' };
    const { message } = await request(staff, 'messages', plain);
    await request(staff, 'attachments', form(plain), 409);
    await get(owner, message.id, 'general', 404);
    await request(staff, 'messages', { room: 'general', nonce: randomUUID(), forward: { room: 'general', id: first.id } }, 400);
    await request(staff, 'messages/' + first.id, { room: 'general', text: 'Edited' }, 400, 'PATCH');
    await request(staff, 'messages/' + first.id, { room: 'general', hidden: true }, 200, 'PATCH');
    await request(staff, 'attachments', form(fields, png, 'image/png', 'ಕನ್ನಡ.png'), 404);
    assert.equal(await count(), 2);
  });

  await t.test('rejects malformed and spoofed uploads, enforces 8 MiB inclusive, forces PDF download', async () => {
    const before = await count();
    await request(staff, 'attachments', { room: 'general' }, 400);
    await request(staff, 'attachments', form({}, Buffer.alloc(0)), 400);
    await request(staff, 'attachments', form({ authorId: owner.user.id }), 400);
    await request(staff, 'attachments', form({ voice: 'true' }), 400);
    await request(staff, 'attachments', form({ text: 'x'.repeat(4001) }), 400);
    await request(staff, 'attachments', form({ nonce: 'bad' }), 400);
    const extra = form();
    extra.append('file', new Blob([png], { type: 'image/png' }), 'duplicate.png');
    await request(staff, 'attachments', extra, 400);
    for (const [type, body] of [['image/svg+xml', Buffer.from('<svg/>')], ['image/png', pdf],
      ['image/jpeg', Buffer.from('<html>')], ['audio/mp4', mp4('vide')], ['video/mp4', mp4('soun')],
      ['audio/webm', png], ['application/pdf', png], ['audio/ogg', pdf], ['audio/mpeg', png]])
      await request(staff, 'attachments', form({}, body, type), 415);
    await request(staff, 'attachments', form({}, Buffer.alloc(maxBytes + 1)), 413);
    assert.equal(await count(), before);
    const full = Buffer.alloc(maxBytes);
    full.write('%PDF-1.5');
    full.write('%%EOF', maxBytes - 5);
    const { message } = await request(staff, 'attachments', form({}, full, 'application/pdf', '../../file\u202e.html'));
    assert.equal(message.attachment.name, 'file.pdf');
    assert.equal(message.attachment.size, maxBytes);
    const file = await get(peer, message.id);
    assert.match(file.headers.get('content-disposition'), /^attachment; .*file\.pdf/);
    assert.equal(file.headers.get('content-type'), 'application/pdf');
    assert.equal(Buffer.from(await file.arrayBuffer()).equals(full), true);
    await get(other, message.id, 'general', 404);
    await get(excluded, message.id, 'general', 403);
    await get(null, message.id, 'general', 401);
  });

  await t.test('audio, video, images, and browser voice containers retain bytes and type', async () => {
    for (const [mime, bytes, kind, canonical = mime] of [
      ['audio/webm;codecs=opus', binary('\x1a\x45\xdf\xa3webm...A_OPUS'), 'voice', 'audio/webm'],
      ['audio/ogg', binary('OggS\x00...OpusHead'), 'voice'],
      ['audio/mp4', mp4('soun'), 'voice'],
      ['audio/x-m4a', mp4('soun'), 'audio', 'audio/mp4'],
      ['audio/mpeg', binary('\xff\xfb\x90\x64....'), 'audio'],
      ['video/mp4', mp4('vide'), 'video'],
      ['image/jpeg', binary('\xff\xd8\xff\xe0\x00\x10JFIF\x00\xff\xd9'), 'image'],
      ['image/gif', Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'), 'image'],
      ['image/webp', binary('RIFF\x0c\x00\x00\x00WEBPVP8 ....'), 'image'],
    ]) {
      const fields = kind === 'voice' ? { voice: 'true' } : {};
      const { message } = await request(staff, 'attachments', form(fields, bytes, mime));
      assert.equal(message.attachment.kind, kind);
      assert.equal(message.attachment.mime, canonical);
      assert.equal(message.text, '');
      const file = await get(owner, message.id);
      assert.equal(file.headers.get('content-type'), canonical);
      assert.equal(Buffer.from(await file.arrayBuffer()).equals(bytes), true);
    }
  });

  await t.test('DM file, reply and deletion scope are restricted to current participants', async () => {
    const room = 'dm_' + peer.user.id;
    const reverse = 'dm_' + staff.user.id;
    const fields = { room, nonce: randomUUID() };
    await request(excluded, 'attachments', form(fields), 403);
    await request(staff, 'attachments', form({ room: 'project_' + owner.user.id }), 403);
    const { message } = await request(staff, 'attachments', form(fields));
    const id = message.id;
    assert.equal(Buffer.from(await (await get(peer, id, reverse)).arrayBuffer()).equals(png), true);
    await get(owner, id, room, 404);
    await get(peer, id, 'general', 404);
    await get(other, id, room, 404);
    await request(staff, 'attachments', form({ replyTo: id }), 404);
    const { message: reply } = await request(peer, 'attachments', form({ room: reverse, replyTo: id }));
    assert.equal(reply.reply.id, id);
    await request(peer, 'messages/' + id + '?room=' + reverse, null, 403, 'DELETE');
    await request(peer, 'messages/' + id, { room: reverse, hidden: true }, 200, 'PATCH');
    await get(peer, id, reverse, 404);
    await request(peer, 'attachments', form({ room: reverse, replyTo: id }), 404);
    assert.equal(Buffer.from(await (await get(staff, id, room)).arrayBuffer()).equals(png), true);
    await request(staff, 'messages/' + id + '?room=' + room, null, 200, 'DELETE');
    await get(staff, id, room, 404);
    assert.equal(await read(id), null);
  });

  await t.test('deleting a conversation removes my file access and keeps the original for other members', async () => {
    const { key: room } = await request(owner, 'channels', { name: 'Deliverables' });
    const fields = { room, nonce: randomUUID() };
    const { message } = await request(staff, 'attachments', form(fields));
    const path = 'conversation?room=' + room + '&through=' + message.id;
    await request(peer, path, null, 200, 'DELETE');
    await get(peer, message.id, room, 404);
    await request(peer, 'attachments', form({ room, replyTo: message.id }), 404);
    assert.deepEqual((await request(peer, '?room=' + room + '&filter=media')).messages, []);
    assert.deepEqual(Buffer.from(await (await get(staff, message.id, room)).arrayBuffer()), png);
    await request(staff, path, null, 200, 'DELETE');
    await request(staff, 'attachments', form(fields), 404);
    assert.deepEqual(Buffer.from(await (await get(owner, message.id, room)).arrayBuffer()), png);
  });

  await t.test('existing sessions lose file access as soon as membership ends', async () => {
    const { message } = await request(owner, 'attachments', form());
    const note = form({ room: 'general', replyTo: message.id, text: 'Review audio', voice: 'true' },
      mp4('soun'), 'audio/mp4', 'Review.m4a');
    const { message: audio } = await request(staff, 'attachments', note);
    assert.equal(audio.reply.id, message.id);
    assert.equal(audio.attachment.kind, 'voice');
    assert.equal(Buffer.from(await (await get(peer, audio.id)).arrayBuffer()).equals(mp4('soun')), true);
    await Account.updateOne({ _id: staff.user.accountId }, { $set: { frozen: true } });
    await request(staff, 'attachments', form(), 403);
    await Membership.updateOne({ workspaceId: workspace._id, localUserId: peer.user.id }, { $set: { state: 'removed' } });
    await get(peer, audio.id, 'general', 401);
    await request(peer, 'attachments', form(), 401);
    assert.equal(Buffer.from(await (await get(owner, audio.id)).arrayBuffer()).equals(mp4('soun')), true);
  });
});
