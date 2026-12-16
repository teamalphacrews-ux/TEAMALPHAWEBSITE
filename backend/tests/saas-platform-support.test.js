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
    async call(token, path, body, expected = 200) {
      const res = await fetch('http://127.0.0.1:' + server.address().port + path, {
        method: body ? 'POST' : 'GET', headers: {
          'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }),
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

// Disposable loopback MongoDB replica set. Never read a production URI.
test('help keeps reports private, enforces revocation, and publishes in-app notices across studios', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires a disposable local Mongo replica set',
}, async t => {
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
  const admin = 'fixture-operator', tickets = member + '/tickets', notices = operator + '/bulletins';
  await call(null, tickets, undefined, 401);
  await call(alice.token, operator + '/tickets', undefined, 403);
  await call(admin, notices, { requestId: randomUUID(), kind: 'offer', title: '', message: 'x' }, 400);
  const data = { requestId: randomUUID(), subject: 'Calendar issue', description: 'Cannot see Tuesday' };
  await call(alice.token, tickets, { ...data, workspaceId: studios[1]._id }, 400);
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
