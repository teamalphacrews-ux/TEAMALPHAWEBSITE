const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
require('../saas/tenantModels').installTenantModels();
const { allowedDuringSetup } = require('../saas/setupAccess');
const { requestAllowed } = require('../utils/moduleAccess');
const { createWorkspaceMiddleware } = require('../saas/access');
const { workspaceDatabase } = require('../saas/tenantContext');
const { Account, Workspace, Membership } = require('../saas/models');
const { tokenHash } = require('../services/studioSecurity');
const { createAuth } = require('../middleware/auth');
const { PlatformBulletin, PlatformTicket, createMemberRouter, createOperatorRouter, purgeAccount } = require('../saas/platformSupport');

const member = '/api/saas/help', operator = '/api/platform/help';
const id = () => new mongoose.Types.ObjectId();

test('restricted team members can request platform help without module or publishing access', () => {
  const user = { role: 'admin', moduleAccess: [] };
  for (const [method, path, allowed] of [
    ['GET', '/tickets', true], ['POST', '/tickets', true], ['GET', '/bulletins', true],
    ['POST', '/bulletins', false], ['POST', '/tickets/one/resolve', false], ['DELETE', '/tickets', false],
  ]) {
    const originalUrl = member + path;
    assert.equal(allowedDuringSetup(method, originalUrl, 'staff'), allowed);
    assert.equal(requestAllowed(user, { method, originalUrl, saas: {} }), allowed);
    assert.equal(requestAllowed(user, { method, originalUrl }), false);
  }
});

function setSupportFlag(t, on) {
  const prior = process.env.STUDIO_AI_SUPPORT_ENABLED;
  process.env.STUDIO_AI_SUPPORT_ENABLED = String(on);
  t.after(() => {
    if (prior === undefined) delete process.env.STUDIO_AI_SUPPORT_ENABLED;
    else process.env.STUDIO_AI_SUPPORT_ENABLED = prior;
  });
}

async function fixtures(t) {
  const env = { JWT_SECRET: randomUUID(), SAAS_ENABLED: 'true' };
  const app = express();
  app.use(express.json());
  app.use(operator, (req, _res, next) => {
    if (req.headers.authorization === 'Bearer fixture-operator') req.operator = { actorId: 'operator' };
    next();
  }, createOperatorRouter());
  app.use('/api', createWorkspaceMiddleware({ env }));
  app.use(member, createMemberRouter({ auth: createAuth({ env }) }));
  const server = await new Promise(resolve => {
    const http = app.listen(0, '127.0.0.1', () => resolve(http));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return {
    async call(token, path, body, expected = 200, headers = {}) {
      const res = await fetch('http://127.0.0.1:' + server.address().port + path, {
        method: body ? 'POST' : 'GET', headers: {
          'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }), ...headers,
        }, body: JSON.stringify(body),
      });
      const payload = await res.text();
      assert.equal(res.status, expected, payload);
      if (expected !== 401) assert.equal(res.headers.get('cache-control'), 'no-store');
      return JSON.parse(payload);
    },
    async signIn(account, studio) {
      const { _id: accountId } = account, { _id: workspaceId } = studio;
      const uid = id(), sid = id();
      const db = mongoose.connection.getClient().db(studio.databaseName);
      await Membership.create({ workspaceId, accountId, localUserId: uid, role: 'staff' });
      await db.collection('users').insertOne({ _id: uid, role: 'admin', moduleAccess: [] });
      const token = jwt.sign({ user: { id: String(uid), role: 'admin' }, sid, workspaceId, accountId }, env.JWT_SECRET);
      await db.collection('adminsessions').insertOne({
        _id: sid, tokenHash: tokenHash(token), user: uid, createdAt: new Date(),
        lastSeenAt: new Date(), expiresAt: new Date(Date.now() + 600_000),
      });
      return { token, revoke: () => db.collection('adminsessions').updateOne({ _id: sid }, { $set: { revokedAt: new Date() } }) };
    },
  };
}

async function teams(t) {
  await require('./platformRegistry').startRegistry(t);
  const studios = ['North', 'South'].map(name => {
    const _id = id();
    return { _id, name, slug: name.toLowerCase(), databaseName: workspaceDatabase(_id),
      ownerAccountId: id(), setupStep: 1, trialEndsAt: new Date(), state: 'active' };
  });
  await Promise.all([PlatformTicket.init(), PlatformBulletin.init()]);
  await Workspace.insertMany(studios);
  const [a, b] = await Account.create(['Alice', 'Bob'].map(firstName => ({
    firstName, email: firstName.toLowerCase() + '@example.test', passwordHash: 'test',
  })));
  const { signIn, call } = await fixtures(t);
  const alice = await signIn(a, studios[0]), aliceSouth = await signIn(a, studios[1]), bob = await signIn(b, studios[0]);
  return { studios, a, b, alice, aliceSouth, bob, call };
}

// Disposable loopback MongoDB replica set. Never read a production URI.
test('help keeps reports private, enforces revocation, and publishes in-app notices across studios', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires a disposable local Mongo replica set',
}, async t => {
  setSupportFlag(t, false);
  const { studios, a, alice, aliceSouth, bob, call } = await teams(t);
  assert.deepEqual(await call(alice.token, member + '/config'), { enabled: false });
  const admin = 'fixture-operator', tickets = member + '/tickets', notices = operator + '/bulletins';
  await call(null, tickets, undefined, 401);
  await call(alice.token, operator + '/tickets', undefined, 403);
  await call(admin, notices, { requestId: randomUUID(), kind: 'offer', title: '', message: 'x' }, 400);
  const data = { requestId: randomUUID(), subject: 'Calendar issue', description: 'Cannot see Tuesday' };
  await call(alice.token, tickets, { ...data, workspaceId: studios[1]._id }, 400);
  await call(alice.token, tickets, { ...data, prioritySupport: true }, 400);
  await call(alice.token, tickets + '?status[$ne]=resolved', undefined, 400);
  const [result, duplicate] = await Promise.all([call(alice.token, tickets, data), call(alice.token, tickets, data)]);
  assert.equal(duplicate.ticket.id, result.ticket.id);
  assert.equal(result.ticket.status, 'open');
  await call(alice.token, tickets, { ...data, description: 'changed' }, 409);
  for (const { token } of [bob, aliceSouth]) assert.equal((await call(token, tickets)).total, 0);
  assert.equal((await call(alice.token, tickets)).total, 1);
  const inbox = await call(admin, operator + '/tickets?status=open');
  assert.equal(inbox.tickets[0].email, a.email);
  assert.equal(inbox.tickets[0].studio, 'North');
  const resolve = operator + '/tickets/' + result.ticket.id + '/resolve';
  const answer = { reply: 'Try selecting Month.' };
  await call(bob.token, resolve, answer, 403);
  await call(admin, resolve, answer);
  await call(admin, resolve, answer);
  await call(admin, resolve, { reply: 'Different' }, 409);
  assert.equal((await call(admin, operator + '/tickets?status=open')).total, 0);
  const resolved = (await call(alice.token, tickets + '?status=resolved')).tickets[0];
  assert.equal(resolved.reply, answer.reply);
  assert.deepEqual(Object.keys(resolved).sort(),
    ['createdAt', 'description', 'id', 'reply', 'resolvedAt', 'status', 'subject', 'updatedAt']);
  assert.ok((await PlatformTicket.findById(resolved.id)).purgeAt > new Date());
  for (let i = 0; i < 4; i++) await call(alice.token, tickets, { ...data, requestId: randomUUID() });
  await call(aliceSouth.token, tickets, { ...data, requestId: randomUUID() }, 429);
  await call(bob.token, tickets, data);
  await alice.revoke();
  await call(alice.token, tickets, undefined, 401);
  const msg = { requestId: randomUUID(), title: 'Starter offer', message: 'Contact support for details.', kind: 'offer' };
  await call(admin, notices, { ...msg, expiresAt: new Date(0).toISOString() }, 400);
  const offer = (await call(admin, notices, msg)).bulletin;
  assert.equal((await call(admin, notices, msg)).bulletin.id, offer.id);
  await call(admin, notices, { ...msg, message: 'Different' }, 409);
  for (const { token } of [bob, aliceSouth]) {
    const result = await call(token, member + '/bulletins');
    assert.equal(result.total, 1);
    assert.equal(result.bulletins[0].title, msg.title);
    assert.ok(!('author' in result.bulletins[0]));
  }
  await call(admin, notices + '/' + offer.id + '/withdraw', {});
  assert.equal((await call(bob.token, member + '/bulletins')).total, 0);
  const reminder = (await call(admin, notices, { ...msg, requestId: randomUUID(), kind: 'announcement',
    expiresAt: new Date(Date.now() + 60000).toISOString() })).bulletin;
  await PlatformBulletin.updateOne({ _id: reminder.id }, { $set: { expiresAt: new Date(0) } });
  assert.equal((await call(bob.token, member + '/bulletins')).total, 0);
  assert.equal((await call(admin, notices)).total, 2);
  await PlatformBulletin.insertMany(Array.from({ length: 11 }, (_v, i) => ({
    ...msg, requestId: randomUUID(), title: 'Update ' + i, author: 'operator',
  })));
  const pageOne = await call(bob.token, member + '/bulletins?page=1');
  const pageTwo = await call(bob.token, member + '/bulletins?page=2');
  assert.equal(pageOne.bulletins.length, 10);
  assert.equal(pageTwo.total, 11);
  assert.equal(pageTwo.bulletins.length, 1);
  assert.equal(new Set([...pageOne.bulletins, ...pageTwo.bulletins].map(row => row.id)).size, 11);
  await call(bob.token, member + '/bulletins?page=-1', undefined, 400);

  await mongoose.connection.transaction(session => purgeAccount(a._id, session));
  assert.equal((await call(admin, operator + '/tickets')).total, 1);
  await mongoose.connection.transaction(session => purgeAccount(studios[0].ownerAccountId, session, [studios[0]._id]));
  assert.equal((await call(admin, operator + '/tickets')).total, 0);
});

test('operator queues prioritize current Pro access within severity across pages, including legacy tickets', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires a disposable local Mongo replica set',
}, async t => {
  setSupportFlag(t, true);
  const { studios: [north, south], a, aliceSouth, call } = await teams(t);
  const desk = (path = '') => call('fixture-operator', operator + '/tickets' + path);
  const plan = values => Workspace.updateOne({ _id: south._id }, { $set: values });
  const ticket = (studio, subject, n, fields) => ({
    _id: id(), workspaceId: studio._id, accountId: a._id, requestId: randomUUID(),
    subject, description: 'Details', status: 'open', createdAt: new Date(n), updatedAt: new Date(n), ...fields,
  });
  const older = ticket(south, 'Older', 1); // pre-existing ticket without a priority field
  await PlatformTicket.collection.insertMany([
    older, ticket(north, 'Urgent', 0, { priority: 'urgent' }),
    ...Array.from({ length: 10 }, (_, n) => ticket(north, 'Normal ' + n, n + 2, { priority: 'normal' })),
    ticket(north, 'Resolved', 20, { status: 'resolved', priority: 'urgent' }),
  ]);
  await plan({ subscriptionStatus: 'active', planId: 'studio' });
  assert.equal((await desk('?page=2')).tickets[1].subject, 'Older');
  await plan({ planId: 'scale' });
  const first = await desk(), second = await desk('?page=2');
  assert.equal(first.total, 13);
  assert.deepEqual(first.tickets.slice(0, 3).map(row => [row.subject, row.prioritySupport, row.priority]), [
    ['Urgent', false, 'urgent'], ['Older', true, 'normal'], ['Normal 9', false, 'normal'],
  ]);
  assert.equal(new Set([...first.tickets, ...second.tickets].map(row => row.id)).size, 13);
  assert.equal(second.tickets.at(-1).subject, 'Resolved');
  assert.equal((await desk('?priority=normal')).tickets[0].subject, 'Older');
  assert.equal((await desk('/' + older._id)).ticket.prioritySupport, true);
  const mine = await call(aliceSouth.token, member + '/tickets');
  assert.equal(mine.total, 1);
  assert.equal('prioritySupport' in mine.tickets[0], false);
  await plan({ subscriptionStatus: 'expired' });
  assert.equal((await desk('/' + older._id)).ticket.prioritySupport, false);
  assert.equal((await desk('?page=2')).tickets[1].subject, 'Older');

  // Both operator interfaces read the same queue, including time-limited extensions.
  process.env.STUDIO_AI_SUPPORT_ENABLED = 'false';
  const legacy = await fixtures(t);
  const inbox = () => legacy.call('fixture-operator', operator + '/tickets?status=open');
  await plan({ bonusUntil: new Date(Date.now() + 60000) });
  const row = (await inbox()).tickets[1];
  assert.equal(row.subject, 'Older');
  assert.equal(row.prioritySupport, true);
  assert.equal(row.description, 'Details');
  await plan({ state: 'suspended' });
  assert.equal((await inbox()).tickets[1].subject, 'Normal 9');
});

test('assisted reports require a scoped live preview, prevent retries and keep the thread private', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires a disposable local Mongo replica set',
}, async t => {
  setSupportFlag(t, true);
  const { SupportAudit, SupportIssue } = require('../saas/supportCore');
  const { studios, a, alice, aliceSouth, bob, call } = await teams(t);
  await Promise.all([PlatformTicket, SupportIssue, SupportAudit].map(model => model.createIndexes()));
  const admin = 'fixture-operator', tickets = member + '/tickets', issues = member + '/issues';
  const mine = (...args) => call(alice.token, ...args);
  const desk = (path, ...args) => call(admin, operator + '/tickets' + path, ...args);
  const header = { 'X-Support-Action': 'submit-ticket' };
  const submit = (body, status = 200, token = alice.token) => call(token, tickets, body, status, header);
  const file = { name: 'private-file.txt', type: 'text/plain', text: 'Saved\nPassword: hide-me\nhttps://example.test/client/token' };
  assert.deepEqual(await mine(member + '/config'), { enabled: true });
  assert.deepEqual(await call(admin, operator + '/config'), { enabled: true });
  await mine(tickets, { requestId: randomUUID(), subject: 'Unverified', description: 'Direct' }, 403);
  await submit({ requestId: randomUUID(), subject: 'Unverified', description: 'Direct' }, 400);
  const question = await mine(issues, { requestId: randomUUID(), message: 'Please submit a ticket' });
  assert.equal(question.eligible, false);
  await mine(issues + '/' + question.id + '/preview', {}, 409);
  const issue = await mine(issues, { requestId: randomUUID(), message: 'My files are missing', context: { module: 'projects' } });
  assert.equal(issue.eligible, true);
  const preview = issues + '/' + issue.id + '/preview';
  const stale = await mine(preview, {});
  const { priority, ...draft } = await mine(preview, {});
  assert.equal(priority, 'urgent');
  const report = { ...draft, subject: 'Missing files', description: 'My files are missing. OTP: 619823',
    requestId: randomUUID(), attachments: [file] };
  await mine(tickets, report, 403);
  await submit({ ...report, priority: 'urgent' }, 400);
  await submit({ ...report, prioritySupport: true }, 400);
  await submit({ ...report, issueId: question.id }, 409);
  await submit({ ...report, previewToken: stale.previewToken }, 409);
  await submit({ ...report, previewToken: '0'.repeat(64) }, 409);
  await submit({ ...report, subject: '\u200b' }, 400);
  for (const { token } of [bob, aliceSouth]) await submit(report, 409, token);
  for (const change of [{ type: 'text/html' }, { name: '../file.txt' }, { text: '<script>alert(1)</script>' },
    { text: 'é'.repeat(4100) }, { text: 'x\0z' }]) await submit({ ...report, attachments: [{ ...file, ...change }] }, 400);
  assert.equal(await PlatformTicket.countDocuments(), 0);
  assert.ok(!(await SupportIssue.findById(issue.id)).submittedAt);

  // If the database rejects a later write, the ticket and preview consumption
  // must roll back together. A retry with the same draft should succeed.
  const fail = t.mock.method(SupportAudit, 'create', async () => { throw new Error('fixture failure'); });
  await submit(report, 503);
  fail.mock.restore();
  assert.equal(await PlatformTicket.countDocuments(), 0);
  assert.ok(!(await SupportIssue.findById(issue.id)).submittedAt);
  const attempts = await Promise.all([submit(report), submit(report), submit({ ...report, requestId: randomUUID() })]);
  assert.equal(attempts.filter(attempt => !attempt.existing).length, 1);
  assert.equal(new Set(attempts.map(attempt => attempt.ticket.id)).size, 1);
  const { ticket } = attempts[0], path = tickets + '/' + ticket.id;
  assert.equal(ticket.priority, 'urgent');
  assert.match(ticket.number, /^SX-/);
  assert.equal(ticket.attachments[0].name, 'details.txt');
  assert.equal((await mine(issues + '/' + issue.id)).ticketId, ticket.id);
  assert.equal((await mine(preview, {})).ticketId, ticket.id);
  assert.equal(await PlatformTicket.countDocuments(), 1);
  const stored = await PlatformTicket.findById(ticket.id).select('+operations');
  assert.doesNotMatch(JSON.stringify(stored), /619823|hide-me|example\.test|private-file|previewToken/);
  assert.equal(await SupportAudit.countDocuments({ action: 'ticket.submit' }), 1);
  await submit({ ...report, requestId: stored.requestId, subject: 'Different subject' }, 409);
  assert.equal((await mine(tickets)).total, 1);
  assert.equal((await mine(path)).ticket.id, ticket.id);
  assert.equal((await mine(member + '/bulletins')).ticketUpdateAt, null);
  for (const { token } of [bob, aliceSouth]) {
    assert.equal((await call(token, tickets)).total, 0);
    await call(token, path, undefined, 404);
    await call(token, path + '/reply', { requestId: randomUUID(), text: 'Access check' }, 404);
  }

  const detail = '/' + ticket.id, update = detail + '/update';
  await mine(operator + '/tickets' + update, { requestId: randomUUID(), priority: 'low' }, 403);
  await desk('?assignment=unknown', undefined, 400);
  assert.equal((await desk('?status=open&priority=urgent&assignment=unassigned')).total, 1);
  const note = { requestId: randomUUID(), note: 'Private instruction. PIN: 8431', assigned: true, priority: 'high' };
  const staff = (await desk(update, note)).ticket;
  assert.equal(staff.assigned, true);
  assert.ok(staff.history.length);
  assert.equal(staff.notes.length, 1);
  assert.equal((await desk(update, note)).ticket.notes.length, 1);
  assert.doesNotMatch(JSON.stringify(staff.notes), /8431/);
  await desk(update, { ...note, reply: 'Cannot combine notes and replies' }, 400);
  await desk(update, { ...note, note: 'Changed' }, 409);
  const queue = await desk('?status=open&priority=high&assignment=mine');
  assert.equal(queue.total, 1);
  assert.equal(queue.tickets[0].studio, studios[0].name);
  assert.ok(!('notes' in queue.tickets[0]));
  assert.equal((await desk(detail)).ticket.notes.length, 1);
  for (const data of [await mine(tickets), await mine(path)]) {
    assert.doesNotMatch(JSON.stringify(data), /Private instruction|notes|operations|history|assigned|@example|actorId/);
  }
  assert.equal((await mine(path)).ticket.updatedAt, ticket.updatedAt);
  assert.equal((await mine(member + '/bulletins')).ticketUpdateAt, null);

  await desk(update, { requestId: randomUUID(), status: 'resolved' }, 400);
  const ask = { requestId: randomUUID(), status: 'waiting', reply: 'Check the archive.', attachments: [file] };
  await desk(update, ask);
  assert.equal((await desk(update, ask)).ticket.messages.length, 1);
  const notice = (await mine(member + '/bulletins')).ticketUpdateAt;
  assert.ok(notice);
  assert.equal((await mine(tickets)).ticketUpdateAt, notice);
  assert.equal((await call(aliceSouth.token, member + '/bulletins')).ticketUpdateAt, null);
  const reply = { requestId: randomUUID(), text: 'Still missing. Password: hidden-value', attachments: [file] };
  const answered = (await mine(path + '/reply', reply)).ticket;
  assert.equal(answered.status, 'in_progress');
  assert.equal(answered.messages.length, 2);
  assert.equal(answered.messages[0].author, 'staff');
  assert.equal(answered.messages[1].author, 'member');
  assert.doesNotMatch(JSON.stringify(answered), /hidden-value|Private instruction|hide-me/);
  assert.equal((await mine(path + '/reply', reply)).ticket.messages.length, 2);
  await mine(path + '/reply', { ...reply, text: 'Different' }, 409);
  await mine(path + '/reopen', { ...reply, requestId: randomUUID() }, 409);
  await desk(update, { requestId: randomUUID(), status: 'resolved', reply: 'Restore from archive.' });
  assert.ok((await PlatformTicket.findById(ticket.id)).purgeAt > new Date());
  await mine(path + '/reply', { ...reply, requestId: randomUUID() }, 409);
  const reopen = { requestId: randomUUID(), text: 'Still unresolved.' };
  await mine(path + '/reopen', reopen);
  const reopened = (await mine(path + '/reopen', reopen)).ticket;
  assert.equal(reopened.status, 'open');
  assert.equal(reopened.events.at(-1).action, 'Reopened');
  assert.equal(reopened.messages.length, 4);
  assert.ok(!(await PlatformTicket.findById(ticket.id)).purgeAt);
  assert.ok(await SupportAudit.exists({ actor: 'operator', action: 'ticket.update', target: ticket.id }));
  assert.ok(await SupportAudit.exists({ actor: 'operator', action: 'ticket.view', target: ticket.id }));
  assert.ok(await SupportAudit.exists({ actor: 'operator', action: 'ticket.list', target: ticket.id }));
  assert.doesNotMatch(JSON.stringify(await SupportAudit.find({})), /private instruction|hide-me|8431|hidden-value/i);

  const old = await PlatformTicket.create({ workspaceId: studios[0]._id, accountId: a._id, requestId: randomUUID(),
    subject: 'Old issue', description: 'Existing ticket', status: 'resolved', reply: 'Previous reply', resolvedAt: new Date() });
  const oldPath = tickets + '/' + old._id;
  assert.equal((await mine(oldPath)).ticket.reply, 'Previous reply');
  const revived = (await mine(oldPath + '/reopen', reopen)).ticket;
  assert.deepEqual(revived.messages.map(m => m.text), ['Previous reply', reopen.text]);
  await desk(update, { requestId: randomUUID(), status: 'waiting', reply: 'Any changes?' });
  process.env.STUDIO_AI_SUPPORT_ENABLED = 'false';
  const rollback = await fixtures(t);
  const waiting = await rollback.call(admin, operator + '/tickets?status=open');
  assert.equal(waiting.tickets.find(row => row.id === ticket.id)?.status, 'open');
  await rollback.call(admin, operator + '/tickets/' + ticket.id + '/resolve', { reply: 'Archive restored.' });
  process.env.STUDIO_AI_SUPPORT_ENABLED = 'true';
  const restored = (await mine(path)).ticket;
  assert.equal(restored.messages.at(-1).text, 'Archive restored.');
  assert.equal(restored.status, 'resolved');
  await alice.revoke();
  await mine(path, undefined, 401);
  await mongoose.connection.transaction(session => purgeAccount(a._id, session));
  assert.equal(await PlatformTicket.countDocuments({ accountId: a._id }), 0);
  assert.equal(await SupportIssue.countDocuments({ accountId: a._id }), 0);
  assert.equal(await SupportAudit.countDocuments({ accountId: a._id }), 0);
});
