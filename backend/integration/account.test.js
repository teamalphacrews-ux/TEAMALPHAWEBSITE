// STUDIO_AUDIT_MONGOD=/absolute/path/to/mongod node --test integration/account.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { mkdtemp, realpath, rm } = require('node:fs/promises');
const net = require('node:net');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const mongoose = require('mongoose');
const { MongoClient, ObjectId } = mongoose.mongo;
const secret = () => randomBytes(32).toString('hex');

// Verify the process owns the new directory and loopback port before writing anything.
async function isolatedRegistry(t) {
  const executable = process.env.STUDIO_AUDIT_MONGOD;
  assert.ok(path.isAbsolute(executable));
  for (const key of ['MONGO_URI', 'MONGODB_URI', 'MONGO_URL', 'DATABASE_URL']) assert.equal(process.env[key], undefined);
  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const dir = await mkdtemp(path.join(tmpdir(), 'studio-account-'));
  const nonce = randomBytes(8).toString('hex'), replica = 'accounts_' + nonce;
  const url = 'mongodb://127.0.0.1:' + port;
  const child = spawn(executable, ['--dbpath', dir, '--bind_ip', '127.0.0.1', '--port', String(port),
    '--replSet', replica, '--wiredTigerCacheSizeGB', '0.25', '--logpath', path.join(dir, 'mongo.log')], { stdio: 'ignore' });
  t.after(async () => {
    await mongoose.disconnect();
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, 'exit');
      child.kill('SIGTERM');
      await stopped;
    }
    await rm(dir, { recursive: true, force: true });
  });
  await once(child, 'spawn');
  const client = new MongoClient(url, { directConnection: true, serverSelectionTimeoutMS: 10000 });
  try {
    await client.connect();
    const admin = client.db('admin');
    const { parsed } = await admin.command({ getCmdLineOpts: 1 });
    assert.equal(await realpath(parsed.storage.dbPath), await realpath(dir));
    assert.equal(parsed.net.bindIp, '127.0.0.1');
    assert.equal(parsed.net.port, port);
    assert.equal(parsed.replication.replSet, replica);
    assert.equal((await admin.command({ serverStatus: 1 })).pid, child.pid);
    await admin.command({ replSetInitiate: { _id: replica, members: [{ _id: 0, host: '127.0.0.1:' + port }] } });
    for (let n = 0; n < 120 && !(await admin.command({ hello: 1 })).isWritablePrimary; n++) await delay(100);
    assert.equal((await admin.command({ hello: 1 })).isWritablePrimary, true);
  } finally { await client.close(); }
  await mongoose.connect(url + '/account_registry_' + nonce, { replicaSet: replica, serverSelectionTimeoutMS: 10000 });
}

test('Studio OS account details and permanent deletion', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'requires a local mongod executable', timeout: 120000,
}, async t => {
  Object.assign(process.env, {
    NODE_ENV: 'test', SAAS_ENABLED: 'true', SAAS_SIGNUP_ENABLED: 'true', JWT_SECRET: secret(),
    FRONTEND_URL: 'http://127.0.0.1', CLOUDINARY_CLOUD_NAME: '', CLOUDINARY_API_KEY: '', CLOUDINARY_API_SECRET: '',
    RAZORPAY_KEY_ID: '', RAZORPAY_KEY_SECRET: '',
  });
  const gate = require('../services/studioArchiveGate');
  gate.installWriteFence(mongoose);
  require('../saas/tenantModels').installTenantModels(mongoose);
  const { Account, Membership, Workspace, Invitation, OAuthFlow } = require('../saas/models');
  const express = require('express'), app = express();
  const disconnected = [];
  app.set('io', { disconnectAccountSessions: accountId => disconnected.push(accountId), to: () => ({ emit() {} }) });
  app.use(express.json());
  app.use('/api', require('../saas/access').createWorkspaceMiddleware(), gate.middleware());
  app.use('/api/saas', require('../saas/routes'));
  await isolatedRegistry(t);
  await Promise.all([Account, Membership, Workspace, Invitation, OAuthFlow].map(model => model.init()));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port + '/api/saas/';
  async function call(method, endpoint, token, body, status = 200) {
    const response = await fetch(origin + endpoint, {
      method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, method + ' ' + endpoint + ' ' + (data.msg || data.error || ''));
    if (endpoint.startsWith('account') && status === 200) assert.match(response.headers.get('cache-control'), /no-store/);
    return data;
  }
  function tenant(user) {
    assert.match(user.workspace.id, /^[a-f0-9]{24}$/);
    return mongoose.connection.getClient().db('studio_' + user.workspace.id);
  }
  // Simulate a Plus workspace for tests that need concurrent sessions or invitations.
  const enablePlus = id => Workspace.updateOne({ _id: id }, { $set: { planId: 'studio', seatLimit: 3 } });
  async function signup(name) {
    const password = secret();
    const result = await call('POST', 'signup', null, {
      firstName: name, lastName: 'Tester', studioName: name, email: name.toLowerCase() + '@example.test', password,
    }, 201);
    return { ...result, password };
  }
  async function finishSetup(token) {
    for (const step of [1, 2]) await call('PATCH', 'setup', token, { step, details: {} });
    await call('POST', 'setup/complete', token, { details: {} });
  }
  const details = (token, status) => call('GET', 'account', token, undefined, status);
  const remove = (token, body, status) => call('POST', 'account/delete', token, body, status);
  const confirmation = ({ deletion }, password) => ({ confirmation: 'DELETE', review: deletion.review, password });
  async function assertRemoved(user) {
    assert.equal(await Account.exists({ _id: user.accountId }), null);
    assert.equal(await Membership.exists({ accountId: user.accountId }), null);
    const db = tenant(user);
    assert.equal(await db.collection('users').countDocuments({ _id: new ObjectId(user.id) }), 0);
    assert.equal(await db.collection('adminsessions').countDocuments({ user: new ObjectId(user.id) }), 0);
    if (user.workspace.role === 'owner') {
      assert.equal(await Workspace.exists({ _id: user.workspace.id }), null);
      assert.equal(await db.collection('studioconfigs').countDocuments(), 0);
    }
  }

  await t.test('setup permits private account details, name edits and explicit deletion of an empty studio', async () => {
    const { user, token, password } = await signup('Solo');
    await enablePlus(user.workspace.id);
    await details(null, 401);
    await call('PATCH', 'account', null, {}, 401);
    await remove(null, {}, 401);
    const account = await details(token);
    assert.equal(account.accountId, user.accountId);
    assert.equal(account.email, user.email);
    assert.equal(account.firstName, 'Solo');
    assert.equal(account.lastName, 'Tester');
    assert.equal(account.provider, 'password');
    assert.ok(Number.isFinite(Date.parse(account.createdAt)));
    assert.deepEqual(account.studios, [{ id: user.workspace.id, name: 'Solo', role: 'owner' }]);
    assert.deepEqual(account.deletion.blockers, []);
    assert.ok(typeof account.deletion.review === 'string' && account.deletion.review.length > 0);
    assert.doesNotMatch(JSON.stringify(account), /passwordHash|resetToken|oauthSubject|databaseName|credentialVersion/);
    const name = { firstName: 'New', lastName: 'Name' };
    for (const change of [{ firstName: ' ' }, { email: 'other@example.test' }, { role: 'admin' }]) {
      await call('PATCH', 'account', token, { ...name, ...change }, 400);
    }
    assert.equal((await details(token)).firstName, 'Solo');
    const updated = await call('PATCH', 'account', token, name);
    assert.equal(updated.firstName, name.firstName);
    assert.equal((await details(token)).lastName, name.lastName);
    const second = await call('POST', 'login', null, { email: user.email, password });
    assert.equal(second.user.firstName, name.firstName);
    const body = confirmation(updated, password);
    for (const change of [{ confirmation: 'DELETE ' }, { confirmation: 'delete' }, { workspaceId: user.workspace.id },
      { review: undefined }, { password: undefined }]) {
      await remove(token, { ...body, ...change }, 400);
    }
    await remove(token, { ...body, password: secret() }, 401);
    assert.equal((await details(second.token)).email, user.email);
    assert.deepEqual(await remove(token, body), {
      deleted: true, accountId: user.accountId, scopes: [{ workspaceId: user.workspace.id, userId: user.id }],
    });
    await assertRemoved(user);
    assert.deepEqual(disconnected, [user.accountId]);
    for (const previous of [token, second.token]) await details(previous, 401);
    await call('POST', 'login', null, { email: user.email, password }, 401);
  });

  await t.test('a new studio requires a new review, and every studio must be empty before deletion', async () => {
    const first = await signup('North');
    await finishSetup(first.token);
    const initial = await details(first.token);
    const second = await call('POST', 'workspaces', first.token, { studioName: 'South' }, 201);
    await finishSetup(second.token);
    const db = tenant(second.user);
    const all = await details(first.token);
    assert.equal(all.studios.length, 2);
    assert.deepEqual(all.deletion.blockers, []);
    assert.notEqual(all.deletion.review, initial.deletion.review);
    await remove(first.token, confirmation(initial, first.password), 409);
    await remove(second.token, confirmation(all, first.password), 409);
    const record = { _id: new ObjectId(), description: 'Keep this invoice until a separate reset' };
    await db.collection('invoices').insertOne(record);
    await remove(first.token, confirmation(all, first.password), 409);
    const blocked = await details(first.token);
    assert.match(blocked.deletion.blockers.join(' '), /South.*reset/i);
    await remove(first.token, confirmation(blocked, first.password), 409);
    assert.deepEqual(await db.collection('invoices').findOne({}), record);
    assert.equal(await Workspace.countDocuments({ ownerAccountId: first.user.accountId }), 2);
    assert.equal(await Membership.countDocuments({ accountId: first.user.accountId }), 2);
    await call('POST', 'workspace/reset', second.token, { confirmation: 'RESET', revision: 0 });
    const cleared = await details(first.token);
    assert.deepEqual(cleared.deletion.blockers, []);
    assert.notEqual(cleared.deletion.review, all.deletion.review);
    const result = await remove(first.token, confirmation(cleared, first.password));
    assert.deepEqual(result.scopes.map(scope => scope.workspaceId).sort(),
      [first.user.workspace.id, second.user.workspace.id].sort());
    for (const { user, token } of [first, second]) {
      await assertRemoved(user);
      await details(token, 401);
    }
  });

  await t.test('active billing and unresolved checkout each block deletion without changing billing', async () => {
    const { user, password, token } = await signup('Billing');
    const target = { _id: user.workspace.id };
    for (const fields of [{ checkoutState: 'creating' }, { subscriptionStatus: 'active', razorpaySubscriptionId: 'sub_fixture' }]) {
      await Workspace.updateOne(target, { $set: fields });
      const account = await details(token);
      assert.match(account.deletion.blockers.join(' '), /subscription|checkout/i);
      const before = await Workspace.findOne(target).lean();
      await remove(token, confirmation(account, password), 409);
      assert.deepEqual(await Workspace.findOne(target).lean(), before);
      assert.ok(await Account.exists({ _id: user.accountId }));
      await Workspace.updateOne(target, { $unset: { checkoutState: 1 } });
    }
  });

  await t.test('a team blocks owner deletion, but a staff member can leave without erasing shared work', async () => {
    const owner = await signup('Team');
    await enablePlus(owner.user.workspace.id);
    await finishSetup(owner.token);
    const email = 'staff@example.test', password = secret();
    const invite = await call('POST', 'invitations', owner.token, { email, role: 'staff' }, 201);
    const pending = await details(owner.token);
    assert.match(pending.deletion.blockers.join(' '), /invitation/i);
    await remove(owner.token, confirmation(pending, owner.password), 409);
    const code = new URL(invite.acceptUrl).pathname.split('/').pop();
    const staff = await call('POST', 'invitations/' + code + '/accept', null, { firstName: 'Staff', lastName: 'Tester', password });
    const team = await details(owner.token);
    assert.match(team.deletion.blockers.join(' '), /team/i);
    await remove(owner.token, confirmation(team, owner.password), 409);
    const workspaceId = owner.user.workspace.id, db = tenant(owner.user);
    const devices = mongoose.connection.db.collection('studiopushdevices');
    for (const { user } of [owner, staff]) {
      await devices.insertOne({ workspaceKey: workspaceId, userId: user.id, tokenHash: secret() });
      await db.collection('gmailconnections').insertOne({ userId: new ObjectId(user.id), fixture: secret() });
    }
    await db.collection('leads').insertOne({ createdBy: new ObjectId(staff.user.id), title: 'Shared work' });
    const ownerId = new ObjectId(owner.user.id);
    const sharedRecords = () => Promise.all([
      db.collection('users').findOne({ _id: ownerId }),
      db.collection('adminsessions').find({ user: ownerId }).toArray(),
      db.collection('gmailconnections').findOne({ userId: ownerId }),
      db.collection('studioconfigs').findOne({ key: 'studio' }),
      db.collection('leads').find().toArray(),
    ]);
    const before = await sharedRecords();
    assert.equal((await Workspace.findById(workspaceId)).seatsReserved, 2);
    // Even with no studio modules assigned, the login belongs to this person.
    await db.collection('users').updateOne({ _id: new ObjectId(staff.user.id) }, { $set: { moduleAccess: [] } });
    await call('GET', 'workspace', staff.token, undefined, 403);
    const saved = await call('PATCH', 'account', staff.token, { firstName: 'Tara' });
    assert.equal(saved.firstName, 'Tara');
    assert.equal(saved.lastName, 'Tester');
    const account = await details(staff.token);
    assert.deepEqual(account.studios, [{ id: workspaceId, name: 'Team', role: 'staff' }]);
    assert.deepEqual(account.deletion.blockers, []);
    await remove(staff.token, confirmation(account, password));
    await assertRemoved(staff.user);
    assert.equal(disconnected.at(-1), staff.user.accountId);
    await details(staff.token, 401);
    assert.deepEqual(await sharedRecords(), before);
    assert.equal(await db.collection('gmailconnections').countDocuments({ userId: new ObjectId(staff.user.id) }), 0);
    assert.deepEqual(await devices.distinct('userId', { workspaceKey: workspaceId }), [owner.user.id]);
    assert.equal(await Invitation.countDocuments({ email }), 0);
    assert.equal((await Workspace.findById(workspaceId)).seatsReserved, 1);
    assert.equal((await call('GET', 'workspace', owner.token)).members.length, 1);
    assert.equal((await details(owner.token)).accountId, owner.user.accountId);
  });

  await t.test('an inconsistent invitation seat rolls back deletion and a retry releases only the reserved seat', async () => {
    const host = await signup('Inviter');
    await enablePlus(host.user.workspace.id);
    await finishSetup(host.token);
    const { user, token, password } = await signup('Invitee');
    const before = await details(token);
    const { invitation } = await call('POST', 'invitations', host.token, { email: user.email, role: 'admin' }, 201);
    await remove(token, confirmation(before, password), 409);
    const review = await details(token);
    assert.deepEqual(review.deletion.blockers, []);
    const db = tenant(user), target = { _id: host.user.workspace.id };
    const records = () => Promise.all(['users', 'adminsessions', 'studioconfigs'].map(name => db.collection(name).find().toArray()));
    const original = await records();
    // The invitation is genuine, but the counter no longer includes its reservation.
    // This forces a real transaction failure after the tenant cleanup has started.
    await Workspace.updateOne(target, { $set: { seatsReserved: 1 } });
    await remove(token, confirmation(review, password), 409);
    assert.deepEqual(await records(), original);
    assert.ok(await Invitation.exists({ _id: invitation.id, state: 'pending' }));
    assert.equal((await details(token)).accountId, user.accountId);
    assert.ok(!disconnected.includes(user.accountId));
    await Workspace.updateOne(target, { $set: { seatsReserved: 2 } });
    await remove(token, confirmation(await details(token), password));
    await assertRemoved(user);
    assert.equal(await Invitation.exists({ _id: invitation.id }), null);
    assert.equal((await Workspace.findOne(target)).seatsReserved, 1);
    assert.equal((await details(host.token)).accountId, host.user.accountId);
  });

  for (const provider of ['google', 'apple']) {
    await t.test(provider + ' requires a provider sign-in within five minutes, even after a studio switch', async () => {
      // Start after provider verification. Only synthetic ready tickets touch the real completion endpoint.
      const { digest } = require('../saas/socialAuth');
      const ticket = secret(), browserProof = secret(), subject = secret();
      await OAuthFlow.create({
        provider, purpose: 'signup', status: 'ready', expiresAt: new Date(Date.now() + 600000),
        stateHash: secret(), proofHash: digest(browserProof), nonceHash: secret(), ticketHash: digest(ticket),
        profile: { subject, email: provider + '@example.test', firstName: 'Social', lastName: 'Tester' },
      });
      const fresh = await call('POST', 'oauth/complete', null, { ticket, browserProof, studioName: 'Social' });
      const { user } = fresh, workspaceId = user.workspace.id;
      await enablePlus(workspaceId);
      const account = await Account.findById(user.accountId);
      const workspace = await Workspace.findById(workspaceId);
      const membership = await Membership.findOne({ workspaceId, accountId: user.accountId });
      for (const accountAuthenticatedAt of [undefined, Date.now() - 301000]) {
        const old = await require('../saas/service').issueSession(account, workspace, membership, {}, { accountAuthenticatedAt });
        const switched = await call('POST', 'workspaces/' + workspaceId + '/switch', old.token, {});
        const review = await details(switched.token);
        assert.equal(review.provider, provider);
        assert.equal(review.deletion.recentSignIn, false);
        await remove(switched.token, confirmation(review), 401);
      }
      const review = await details(fresh.token);
      assert.equal(review.deletion.recentSignIn, true);
      assert.ok(!JSON.stringify(review).includes(subject));
      await remove(fresh.token, confirmation(review));
      await assertRemoved(user);
      await details(fresh.token, 401);
    });
  }
});
