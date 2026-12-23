// STUDIO_AUDIT_MONGOD=/absolute/path/to/mongod node --test integration/workspaceReset.test.js
// Owns a new loopback replica set. Never accepts a URI or touches an existing database.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, realpath, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { randomBytes } = require('node:crypto');
const { spawn, fork } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { MongoClient, ObjectId } = require('mongoose').mongo;

async function unusedPort() {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  server.close(); await once(server, 'close'); return port;
}
async function stop(child, signal) {
  if (!child || child.exitCode != null || child.signalCode != null) return;
  const exited = once(child, 'exit');
  if (signal) child.kill(signal); else child.disconnect();
  await exited;
}
test('commercial reset preserves two-studio access, removes scoped business data and retries cleanup without another deletion', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'requires a local mongod executable', timeout: 120000,
}, async t => {
  for (const name of ['MONGO_URI', 'MONGODB_URI', 'MONGO_URL', 'DATABASE_URL'])
    assert.ok(!process.env[name], 'Refusing a supplied database environment: ' + name);
  assert.ok(path.isAbsolute(process.env.STUDIO_AUDIT_MONGOD), 'Use an explicit local mongod binary');
  const nonce = randomBytes(8).toString('hex');
  const dir = await mkdtemp(path.join(tmpdir(), 'studio-reset-owned-'));
  const port = await unusedPort(), setName = 'studioReset_' + nonce;
  const client = new MongoClient('mongodb://127.0.0.1:' + port + '/?directConnection=true', { serverSelectionTimeoutMS: 10000 });
  let mongo, service, origin, verifiedOwnership = false;
  const registryName = 'reset_registry_' + nonce;
  const allowedTenantNames = new Set();
  const database = name => {
    assert.equal(verifiedOwnership, true, 'No database access before ownership is verified');
    assert.ok(name === registryName || allowedTenantNames.has(name), 'Database must belong to this test');
    return client.db(name);
  };
  t.after(async () => {
    await stop(service);
    await client.close();
    await stop(mongo, 'SIGTERM');
    // Only this mkdtemp directory is ever removed; never issue dropDatabase.
    await rm(dir, { recursive: true, force: true });
  });
  mongo = spawn(process.env.STUDIO_AUDIT_MONGOD, ['--dbpath', dir, '--bind_ip', '127.0.0.1', '--port', String(port),
    '--replSet', setName, '--wiredTigerCacheSizeGB', '0.25', '--logpath', path.join(dir, 'mongo.log')], { stdio: 'ignore' });
  await once(mongo, 'spawn');
  await client.connect();
  const admin = client.db('admin');
  const options = await admin.command({ getCmdLineOpts: 1 });
  assert.equal(await realpath(options.parsed.storage.dbPath), await realpath(dir));
  assert.equal(options.parsed.net.bindIp, '127.0.0.1');
  assert.equal(options.parsed.net.port, port);
  assert.equal(options.parsed.replication.replSet, setName);
  assert.equal((await admin.command({ serverStatus: 1 })).pid, mongo.pid);
  await admin.command({ replSetInitiate: { _id: setName, members: [{ _id: 0, host: '127.0.0.1:' + port }] } });
  for (let n = 0; n < 120; n++) { if ((await admin.command({ hello: 1 })).isWritablePrimary) break; await delay(100); }
  assert.equal((await admin.command({ hello: 1 })).isWritablePrimary, true);
  verifiedOwnership = true;
  service = fork(path.join(__dirname, 'workspaceResetServer.js'), [String(port), nonce], { execArgv: [], env: {
    NODE_ENV: 'test', SAAS_ENABLED: 'true', SAAS_SIGNUP_ENABLED: 'true',
    JWT_SECRET: randomBytes(32).toString('hex'), BACKUP_SECRET: randomBytes(32).toString('hex'), VAULT_SECRET: randomBytes(32).toString('base64'),
    FRONTEND_URL: 'http://127.0.0.1', PUBLIC_FRONTEND_URL: 'http://127.0.0.1', API_PUBLIC_URL: 'http://127.0.0.1',
  }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const listenPort = await new Promise((resolve, reject) => {
    service.once('exit', () => reject(new Error('Reset HTTP fixture exited during startup')));
    const ready = message => { if (message.ready) { service.off('message', ready); resolve(message.ready); } };
    service.on('message', ready);
  });
  origin = 'http://127.0.0.1:' + listenPort;
  let requestId = 0;
  const control = message => new Promise(resolve => {
    const id = ++requestId;
    const reply = value => { if (value.reply === id) { service.off('message', reply); resolve(value.state); } };
    service.on('message', reply); service.send({ ...message, id });
  });
  async function call(method, route, token, body, expected = 200) {
    assert.ok(origin.startsWith('http://127.0.0.1:'));
    const response = await fetch(origin + '/api' + route, { method, headers: { 'Content-Type': 'application/json', ...(token && { 'x-auth-token': token }) },
      ...(body !== undefined && { body: JSON.stringify(body) }) });
    const data = await response.json();
    assert.equal(response.status, expected, method + ' ' + route + ': ' + JSON.stringify(data));
    return { data, headers: response.headers };
  }
  async function signUp(name) {
    const password = randomBytes(20).toString('hex');
    const { data: auth } = await call('POST', '/saas/signup', null, { firstName: name, lastName: 'Fixture', studioName: name,
      email: name.toLowerCase() + '-' + nonce + '@example.test', password }, 201);
    assert.match(auth.user.workspace.id, /^[a-f0-9]{24}$/);
    allowedTenantNames.add('studio_' + auth.user.workspace.id);
    for (const step of [1, 2]) await call('PATCH', '/saas/setup', auth.token, { step, details: {} });
    await call('POST', '/saas/setup/complete', auth.token, { details: {} });
    return { ...auth, password };
  }
  const a = await signUp('ResetNorth'), b = await signUp('ResetSouth');
  const registry = database(registryName), aDB = database('studio_' + a.user.workspace.id), bDB = database('studio_' + b.user.workspace.id);
  const aId = new ObjectId(a.user.workspace.id), bId = new ObjectId(b.user.workspace.id);
  await registry.collection('saasworkspaces').updateOne({ _id: aId }, { $set: { planId: 'studio', subscriptionStatus: 'active',
    razorpaySubscriptionId: 'sub_fixture' + nonce, razorpayPlanId: 'plan_fixture' + nonce, seatLimit: 3,
    setupRevision: 5, setupReviewStep: 2 } });
  const { data: invitation } = await call('POST', '/saas/invitations', a.token, { email: 'staff-' + nonce + '@example.test', role: 'staff' }, 201);
  const inviteCode = new URL(invitation.acceptUrl).pathname.split('/').pop();
  const { data: staff } = await call('POST', '/saas/invitations/' + inviteCode + '/accept', null, { firstName: 'Staff', lastName: 'Fixture', password: randomBytes(20).toString('hex') });
  const { data: secondSession } = await call('POST', '/saas/login', null, { email: a.user.email, password: a.password });
  const { data: pending } = await call('POST', '/saas/invitations', a.token, { email: 'pending-' + nonce + '@example.test', role: 'admin' }, 201);
  const pendingCode = new URL(pending.acceptUrl).pathname.split('/').pop();
  const ownerId = new ObjectId(a.user.id), staffId = new ObjectId(staff.user.id);
  const clientId = new ObjectId();
  await aDB.collection('users').insertOne({ _id: clientId, firstName: 'Client', role: 'client', email: 'client-' + nonce + '@example.test', password: 'fixture-client-hash' });
  await aDB.collection('adminsessions').insertOne({ _id: new ObjectId(), user: clientId, tokenHash: 'fixture-client-session-' + nonce,
    version: 0, createdAt: new Date(), lastSeenAt: new Date(), expiresAt: new Date(Date.now() + 3600000) });
  const operational = { studioPreferences: { theme: 'dark', colorTheme: 'rosso-corsa' }, galleryTag: 'old-gallery', cloudPassword: 'local-cloud-secret',
    googleAccessToken: 'local-access-secret', googleRefreshToken: 'local-refresh-secret', googleEmail: 'fixture@example.test',
    googleCalendarSource: 'old-calendar', googleConnectionId: 'old-connection', googleSyncLease: 'old-lease',
    vaultPassword: 'local-vault-secret', iv: 'local-iv', leadId: new ObjectId(), clearedChats: [{ contactId: 'deleted-contact' }] };
  await aDB.collection('users').updateMany({ _id: { $in: [ownerId, staffId] } }, { $set: operational });
  await aDB.collection('users').updateOne({ _id: staffId }, { $set: { moduleAccess: ['contacts', 'tasks', 'invoices'] } });
  const chatCollections = ['teamchannels', 'teamposts', 'teamreads'];
  const privateBytes = Buffer.from('test-team-attachment-' + nonce);
  const businessCollections = [...chatCollections, 'studiocontacts', 'leads', 'studioprojects', 'quotations', 'invoices', 'finances', 'tasks', 'notifications',
    'messages', 'galleryimages', 'recoveryrecords', 'studioarchives', 'studioarchivechunks', 'studioassistantconnections', 'future_reset_fixture'];
  for (const name of businessCollections) {
    const privateChat = chatCollections.includes(name) ? { text: 'PRIVATE-CHAT-' + nonce } : {};
    if (name === 'teamposts') privateChat.attachmentBytes = privateBytes;
    await aDB.collection(name).insertOne({ fixture: 'NORTH-' + nonce, secret: 'fixture-business-value', number: 7, ...privateChat });
    await bDB.collection(name).insertOne({ fixture: 'SOUTH-' + nonce, number: 8 });
  }
  await registry.collection('saascalendarbindings').insertMany([{ _id: 'north-' + nonce, workspaceId: aId }, { _id: 'south-' + nonce, workspaceId: bId }]);
  await registry.collection('studiopushdevices').insertMany([{ fixture: nonce, workspaceKey: String(aId), userId: ownerId }, { fixture: nonce, workspaceKey: String(bId), userId: new ObjectId(b.user.id) }]);
  const workspaceBefore = await registry.collection('saasworkspaces').findOne({ _id: aId });
  const otherWorkspaceBefore = await registry.collection('saasworkspaces').findOne({ _id: bId });
  const accountsBefore = await registry.collection('saasaccounts').find().sort({ _id: 1 }).toArray();
  const membershipsBefore = await registry.collection('saasmemberships').find().sort({ _id: 1 }).toArray();
  const invitationsBefore = await registry.collection('saasinvitations').find().sort({ _id: 1 }).toArray();
  const usersBefore = await aDB.collection('users').find({ _id: { $in: [ownerId, staffId] } }).sort({ _id: 1 }).toArray();
  const sessionsBefore = await aDB.collection('adminsessions').find({ user: { $in: [ownerId, staffId] } }).sort({ _id: 1 }).toArray();
  const newOwnerSessions = [];
  const otherBefore = await Promise.all(businessCollections.map(name => bDB.collection(name).find().toArray()));
  const otherIdentityCollections = ['users', 'adminsessions', 'studioconfigs'];
  const otherIdentityBefore = await Promise.all(otherIdentityCollections.map(name => bDB.collection(name).find().sort({ _id: 1 }).toArray()));
  const resetPath = '/saas/workspace/reset';
  const { data: readiness, headers } = await call('GET', resetPath, a.token);
  assert.equal(readiness.eligible, true); assert.equal(readiness.phase, 'idle'); assert.equal(readiness.workspaceId, String(aId));
  const supportReference = String(aId) + '/' + readiness.revision;
  assert.deepEqual(readiness.maintenance, { state: 'ready', unconfirmedOperations: 0, supportReference });
  assert.match(headers.get('cache-control'), /no-store/);
  const confirmation = { revision: readiness.revision, confirmation: 'RESET' };
  await t.test('only the owner can inspect, back up or reset; confirmation is exact and cannot retarget a tenant', async () => {
    await call('GET', resetPath, staff.token, undefined, 403);
    await call('GET', resetPath + '/backup', staff.token, undefined, 403);
    await call('POST', resetPath, staff.token, confirmation, 403);
    await call('POST', resetPath, a.token, { ...confirmation, confirmation: 'RESET ' }, 400);
    await call('POST', resetPath, a.token, { ...confirmation, password: a.password }, 400);
    await call('POST', resetPath, b.token, { ...confirmation, workspaceId: String(aId) }, 400);
    const { data: backup } = await call('GET', resetPath + '/backup', a.token);
    assert.ok(JSON.stringify(backup).includes('NORTH-' + nonce));
    assert.ok(!JSON.stringify(backup).includes('SOUTH-' + nonce));
    assert.ok(!JSON.stringify(backup).includes('PRIVATE-CHAT-' + nonce), 'Business backup excludes private team messages');
    assert.ok(!JSON.stringify(backup).includes(privateBytes.toString('base64')), 'Business backup excludes private files');
    for (const name of ['TeamChannel', 'TeamPost', 'TeamRead']) assert.ok(!Object.hasOwn(backup.collections, name), name);
    for (const secret of ['local-access-secret', 'local-refresh-secret', 'local-vault-secret', 'fixture-client-session-' + nonce])
      assert.ok(!JSON.stringify(backup).includes(secret), 'Business backup must omit account/session/provider credentials');
    const { data: otherBackup } = await call('GET', resetPath + '/backup?workspaceId=' + aId, b.token);
    assert.ok(JSON.stringify(otherBackup).includes('SOUTH-' + nonce));
    assert.ok(!JSON.stringify(otherBackup).includes('NORTH-' + nonce));
    assert.equal(await aDB.collection('leads').countDocuments(), 1);
  });
  await t.test('owner recheck cannot offer a second reset while an exclusive operation is active', async () => {
    const states = registry.collection('studioarchivestates');
    const scope = { _id: aDB.databaseName };
    await states.updateOne(scope, { $set: { maintenanceToken: 'in-progress', maintenanceUntil: new Date(Date.now() + 60000) } });
    try {
      const status = (await call('GET', resetPath, a.token)).data;
      assert.equal(status.eligible, false);
      assert.equal(status.code, 'WORKSPACE_BUSY');
      assert.deepEqual(status.maintenance, { state: 'busy', unconfirmedOperations: 0, retryAfterSeconds: 5, supportReference });
      assert.doesNotMatch(JSON.stringify(status), /in-progress|maintenanceToken/);
      assert.equal((await call('GET', resetPath, b.token)).data.eligible, true);
    } finally {
      await states.updateOne({ ...scope, maintenanceToken: 'in-progress' }, { $unset: { maintenanceToken: 1, maintenanceUntil: 1 } });
    }
    assert.deepEqual((await call('GET', resetPath, a.token)).data, readiness);
  });
  await t.test('an unmarked expired reader still requires offline repair alongside an expired passive reader', async () => {
    const { reconcileStudioMaintenance, maintenanceOptions } = require('../scripts/reconcileStudioMaintenance');
    const flags = ['--workspace=' + aId, '--apply', '--revision=' + readiness.revision, '--backup-verified', '--all-processes-stopped'];
    assert.equal(maintenanceOptions(flags).workspace, String(aId));
    assert.throws(() => maintenanceOptions([...flags, '--workspace', String(bId)]));
    assert.throws(() => maintenanceOptions([...flags, '--revision=0']));
    assert.throws(() => maintenanceOptions(flags.slice(0, -1)));
    const states = registry.collection('studioarchivestates');
    const scope = { _id: aDB.databaseName };
    const repair = { workspace: String(aId), revision: readiness.revision, apply: true, stopped: true, backedUp: true };
    const expired = { id: 'stopped-worker', dataVersion: readiness.revision, expiresAt: new Date(Date.now() - 90000) };
    const passive = { ...expired, id: 'stopped-list', phase: 'passive' };
    await states.updateOne(scope, { $push: { readers: passive } });
    assert.equal((await reconcileStudioMaintenance(registry, { workspace: String(aId) })).blocked, false);
    assert.equal((await reconcileStudioMaintenance(registry, repair)).applied, false);
    await states.updateOne(scope, { $push: { readers: expired } });
    const before = await states.findOne(scope);
    const status = (await call('GET', resetPath, a.token)).data;
    assert.equal(status.eligible, false);
    assert.equal(status.code, 'WORKSPACE_UNCERTAIN_READERS');
    assert.deepEqual(status.maintenance, { state: 'support_required', unconfirmedOperations: 1, supportReference });
    assert.doesNotMatch(JSON.stringify(status), /stopped-worker|stopped-list|readers|maintenanceToken/);
    assert.deepEqual(await states.findOne(scope), before, 'status must be read only');
    const otherStatus = (await call('GET', resetPath, b.token)).data;
    assert.equal(otherStatus.eligible, true);
    assert.equal(otherStatus.maintenance.supportReference, String(bId) + '/' + otherStatus.revision);
    const blocked = await call('POST', resetPath, a.token, confirmation, 409);
    assert.equal(blocked.data.code, 'WORKSPACE_UNCERTAIN_READERS');
    assert.equal((await states.findOne(scope)).uncertainReaders, true);
    await call('GET', resetPath + '/backup', a.token);
    assert.equal((await call('GET', resetPath, a.token)).data.eligible, false);
    const other = await states.findOne({ _id: bDB.databaseName });
    const inspect = await reconcileStudioMaintenance(registry, { workspace: String(aId) });
    assert.equal(inspect.blocked, true);
    assert.equal(inspect.applied, false);
    for (const override of [{ stopped: false }, { backedUp: false }, { revision: repair.revision + 1 }, { workspace: 'legacy' }])
      await assert.rejects(reconcileStudioMaintenance(registry, { ...repair, ...override }));
    await states.updateOne(scope, { $push: { readers: { ...expired, id: 'working', expiresAt: new Date(Date.now() + 60000) } } });
    await assert.rejects(reconcileStudioMaintenance(registry, repair));
    await states.updateOne(scope, { $pull: { readers: { id: 'working' } }, $set: { maintenanceToken: 'other-work' } });
    await assert.rejects(reconcileStudioMaintenance(registry, repair));
    await states.updateOne(scope, { $unset: { maintenanceToken: 1 } });
    assert.equal((await reconcileStudioMaintenance(registry, repair)).applied, true);
    assert.equal((await reconcileStudioMaintenance(registry, repair)).applied, false);
    await states.updateOne(scope, { $unset: { uncertainReaders: 1 }, $push: { readers: expired } });
    assert.equal((await reconcileStudioMaintenance(registry, repair)).applied, true);
    assert.equal((await reconcileStudioMaintenance(registry, { workspace: String(aId) })).blocked, false);
    await assert.rejects(reconcileStudioMaintenance(registry, { ...repair, revision: repair.revision + 1 }));
    assert.deepEqual((await call('GET', resetPath, a.token)).data, readiness);
    assert.deepEqual(await states.findOne({ _id: bDB.databaseName }), other);
    assert.deepEqual(await registry.collection('saasworkspaces').findOne({ _id: aId }), workspaceBefore);
    assert.equal(await aDB.collection('leads').countDocuments(), 1);
  });
  await t.test('a transaction failure rolls back business deletions, credentials and access', async () => {
    await aDB.command({ collMod: 'studioconfigs', validator: { studioName: { $ne: workspaceBefore.name } } });
    try {
      await call('POST', resetPath, a.token, confirmation, 503);
      assert.equal(await aDB.collection('leads').countDocuments(), 1);
      assert.equal((await call('GET', resetPath, a.token)).data.revision, readiness.revision);
      assert.deepEqual(await aDB.collection('users').find({ _id: { $in: [ownerId, staffId] } }).sort({ _id: 1 }).toArray(), usersBefore);
    } finally { await aDB.command({ collMod: 'studioconfigs', validator: {} }); }
  });
  await t.test('cleanup failure persists a resumable phase, retry never repeats record deletion, and completed duplicates are idempotent', async () => {
    await control({ command: 'fail-cleanup', count: 1 });
    await call('POST', resetPath, a.token, confirmation, 503);
    const { data: pendingState } = await call('GET', resetPath, a.token);
    assert.equal(pendingState.phase, 'cleanup'); assert.equal(pendingState.revision, readiness.revision + 1);
    for (const name of businessCollections) assert.equal(await aDB.collection(name).countDocuments(), 0, name);
    await call('GET', '/leads', a.token, undefined, 409);
    await call('POST', '/leads', a.token, { name: 'Must remain blocked during cleanup' }, 409);
    const freshSession = (await call('POST', '/saas/login', null, { email: a.user.email, password: a.password })).data;
    newOwnerSessions.push(new ObjectId(require('jsonwebtoken').decode(freshSession.token).sid));
    assert.equal((await call('GET', resetPath, freshSession.token)).data.phase, 'cleanup');
    const afterCommit = { fixture: 'AFTER-COMMIT-' + nonce };
    await aDB.collection('leads').insertOne(afterCommit);
    const { data: completed } = await call('POST', resetPath, freshSession.token, confirmation);
    assert.deepEqual(completed, { success: true, workspaceId: String(aId), revision: readiness.revision + 1, phase: 'complete', setupRequired: false });
    assert.equal(await aDB.collection('leads').countDocuments({ fixture: afterCommit.fixture }), 1);
    const cleanup = await control({ command: 'state' });
    assert.ok(cleanup.deleteCalls >= 2);
    assert.ok(cleanup.deletedAssets.every(asset => asset.workspaceId === String(aId)));
    const results = await Promise.all([call('POST', resetPath, a.token, confirmation), call('POST', resetPath, a.token, confirmation)]);
    for (const result of results) assert.deepEqual(result.data, completed);
    assert.equal((await control({ command: 'state' })).deleteCalls, cleanup.deleteCalls);
    assert.equal(await aDB.collection('leads').countDocuments({ fixture: afterCommit.fixture }), 1);
    const finalStatus = (await call('GET', resetPath, a.token)).data;
    assert.equal(finalStatus.phase, 'complete'); assert.ok(finalStatus.lastResetAt);
    assert.equal(await registry.collection('saasresetassets').countDocuments({ workspaceId: aId }), 0);
  });
  await t.test('memberships, roles, sessions, invitations, subscription and the other studio survive while local operational state is reset', async () => {
    assert.deepEqual(await registry.collection('saasaccounts').find().sort({ _id: 1 }).toArray(), accountsBefore);
    assert.deepEqual(await registry.collection('saasmemberships').find().sort({ _id: 1 }).toArray(), membershipsBefore);
    assert.deepEqual(await registry.collection('saasinvitations').find().sort({ _id: 1 }).toArray(), invitationsBefore);
    for (const oldUser of usersBefore) {
      const current = await aDB.collection('users').findOne({ _id: oldUser._id }); assert.ok(current);
      for (const key of ['firstName', 'lastName', 'email', 'password', 'role', 'studioOwner', 'moduleAccess', 'sessionVersion', 'accountDisabled']) assert.deepEqual(current[key], oldUser[key], key);
      for (const key of Object.keys(operational)) assert.ok(key === 'studioPreferences' ? current[key]?.theme !== 'dark' : !Object.hasOwn(current, key), key);
    }
    assert.equal(await aDB.collection('users').countDocuments(), 2);
    assert.equal(await aDB.collection('users').countDocuments({ _id: clientId }), 0);
    assert.deepEqual(await aDB.collection('adminsessions').find({ _id: { $in: sessionsBefore.map(session => session._id) } }).sort({ _id: 1 }).toArray(), sessionsBefore);
    assert.equal(await aDB.collection('adminsessions').countDocuments(), sessionsBefore.length + newOwnerSessions.length);
    for (const sessionId of newOwnerSessions) assert.ok(await aDB.collection('adminsessions').findOne({ _id: sessionId, user: ownerId }));
    const currentWorkspace = await registry.collection('saasworkspaces').findOne({ _id: aId });
    for (const key of ['ownerAccountId', 'name', 'slug', 'databaseName', 'planId', 'subscriptionStatus', 'trialEndsAt', 'seatLimit', 'seatsReserved', 'setupStep', 'setupCompletedAt', 'razorpaySubscriptionId', 'razorpayPlanId']) assert.deepEqual(currentWorkspace[key], workspaceBefore[key], key);
    assert.equal(currentWorkspace.setupRevision, workspaceBefore.setupRevision + 1);
    assert.equal(currentWorkspace.setupReviewStep, undefined);
    await call('PATCH', '/saas/setup', a.token, { step: 1, details: { studioName: 'Stale form must not restore settings' }, revision: workspaceBefore.setupRevision }, 409);
    assert.equal((await call('GET', '/saas/setup', a.token)).data.workspace.setupRequired, false);
    for (const auth of [a, secondSession, b]) await call('GET', '/saas/workspaces', auth.token);
    assert.equal((await call('GET', '/studio/preferences', staff.token)).data.preferences.theme, 'vision');
    await call('GET', '/saas/invitations/' + pendingCode);
    for (let index = 0; index < businessCollections.length; index++) assert.deepEqual(await bDB.collection(businessCollections[index]).find().toArray(), otherBefore[index], businessCollections[index]);
    for (let index = 0; index < otherIdentityCollections.length; index++) assert.deepEqual(await bDB.collection(otherIdentityCollections[index]).find().sort({ _id: 1 }).toArray(), otherIdentityBefore[index], otherIdentityCollections[index]);
    assert.deepEqual(await registry.collection('saasworkspaces').findOne({ _id: bId }), otherWorkspaceBefore);
    assert.equal(await registry.collection('saascalendarbindings').countDocuments({ workspaceId: aId }), 0);
    assert.equal(await registry.collection('saascalendarbindings').countDocuments({ workspaceId: bId }), 1);
    assert.equal(await registry.collection('studiopushdevices').countDocuments({ workspaceKey: String(aId) }), 0);
    assert.equal(await registry.collection('studiopushdevices').countDocuments({ workspaceKey: String(bId) }), 1);
    assert.equal(await aDB.collection('studioconfigs').countDocuments(), 1);
    const config = await aDB.collection('studioconfigs').findOne({ key: 'studio' }); assert.equal(config.studioName, workspaceBefore.name);
  });
  await t.test('pending cleanup also accepts its current revision without clearing records again', async () => {
    const before = (await call('GET', resetPath, b.token)).data;
    await control({ command: 'fail-cleanup', count: 1 });
    await call('POST', resetPath, b.token, { revision: before.revision, confirmation: 'RESET' }, 503);
    const pending = (await call('GET', resetPath, b.token)).data;
    assert.equal(pending.phase, 'cleanup');
    const retained = { fixture: 'SOUTH-AFTER-COMMIT-' + nonce };
    await bDB.collection('leads').insertOne(retained);
    const completed = (await call('POST', resetPath, b.token, { revision: pending.revision, confirmation: 'RESET' })).data;
    assert.equal(completed.phase, 'complete'); assert.equal(completed.revision, pending.revision);
    assert.equal(await bDB.collection('leads').countDocuments({ fixture: retained.fixture }), 1);
    assert.equal(await aDB.collection('leads').countDocuments({ fixture: 'AFTER-COMMIT-' + nonce }), 1);
  });
  await t.test('large owner copy matches the size estimate, sanitized content and checksum for this studio only', async () => {
    const backupPath = resetPath + '/backup';
    await call('GET', backupPath + '?estimate=1', staff.token, undefined, 403);
    const contacts = aDB.collection('studiocontacts');
    await contacts.insertMany(Array.from({ length: 5001 }, (_, index) => ({
      firstName: 'Sample ' + index, email: 'sample-' + index + '@example.test', note: '₹'.repeat(600),
      apiKey: 'fixture-api-key', password: 'fixture-password', nested: { authToken: 'fixture-auth-token' },
      thumbnail: 'data:image/png;base64,Zml4dHVyZQ==',
    })));
    const { data: estimate } = await call('GET', backupPath + '?estimate=1&workspaceId=' + bId, a.token);
    assert.equal(estimate.workspaceId, String(aId));
    assert.equal(estimate.revision, readiness.revision + 1);
    assert.equal(estimate.counts.StudioContact, 5001);
    assert.ok(estimate.records > 5000 && estimate.bytes > 8 * 1024 * 1024);
    assert.equal(estimate.downloadable, true);
    assert.equal(estimate.restorable, false);
    assert.equal(estimate.includesFileContents, false);
    assert.ok(estimate.exclusions.length);
    const response = await fetch(origin + '/api' + backupPath, { headers: { Authorization: 'Bearer ' + a.token } });
    assert.equal(response.status, 200);
    const body = Buffer.from(await response.arrayBuffer());
    assert.equal(body.length, estimate.bytes);
    assert.equal(response.headers.get('x-backup-sha256'), require('node:crypto').createHash('sha256').update(body).digest('hex'));
    assert.match(response.headers.get('access-control-expose-headers'), /x-backup-sha256/i);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.equal(response.headers.get('x-backup-workspace'), String(aId));
    assert.equal(response.headers.get('x-backup-revision'), String(estimate.revision));
    assert.equal(response.headers.get('x-backup-bytes'), String(body.length));
    assert.equal(response.headers.get('x-backup-records'), String(estimate.records));
    const copy = JSON.parse(body);
    assert.equal(copy.version, 1);
    assert.equal(copy.format, 'studio-x-os-business-backup');
    assert.equal(copy.workspace.id, String(aId));
    assert.equal(copy.includesFileContents, false);
    assert.equal(copy.collections.StudioContact.length, 5001);
    assert.equal(copy.collections.StudioContact[0].note, '₹'.repeat(600));
    assert.equal(Object.values(copy.collections).reduce((sum, rows) => sum + rows.length, 0), estimate.records);
    for (const excluded of ['fixture-api-key', 'fixture-password', 'fixture-auth-token', 'Zml4dHVyZQ==', 'SOUTH-AFTER-COMMIT-'])
      assert.equal(body.includes(excluded), false, excluded);
    assert.equal(await contacts.countDocuments(), 5001);
  });
});
