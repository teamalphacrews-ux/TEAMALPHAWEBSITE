const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const { createSocialAuth, digest, publicRegistration } = require('../saas/socialAuth');
const { getPolicy, setPolicy, reviewRequest, RegistrationPolicy, RegistrationRequest, admission } = require('../saas/registrationPolicy');

const google = {
  SAAS_ENABLED: 'true', SAAS_SIGNUP_ENABLED: 'google', FRONTEND_URL: 'https://studio.example.test',
  SAAS_GOOGLE_CLIENT_ID: 'example.apps.googleusercontent.com', SAAS_GOOGLE_CLIENT_SECRET: 'fixture-only',
  SAAS_GOOGLE_REDIRECT_URI: 'https://api.example.test/api/saas/oauth/google/callback',
};
const closed = { signupMode: 'closed', approvalRequired: false };
const actor = 'operator-1';
const profile = { subject: 'google-user-1', email: 'owner@example.test', firstName: 'Test', lastName: 'Owner' };
const details = { studioName: 'Test studio' };

test('deployment limits, provider readiness and registry failure cannot silently open public registration', async t => {
  const query = t.mock.method(RegistrationPolicy, 'findById', () => ({ lean: async () => ({ mode: 'approval', revision: 1 }) }));
  assert.deepEqual(await publicRegistration({ ...google, SAAS_SIGNUP_ENABLED: 'false' }), closed);
  assert.deepEqual(await publicRegistration({ ...google, SAAS_SIGNUP_ENABLED: 'true', SAAS_GOOGLE_CLIENT_SECRET: '' }), closed);
  assert.deepEqual(await publicRegistration({ ...google, SAAS_SIGNUP_ENABLED: 'true' }), { signupMode: 'google', approvalRequired: true });
  query.mock.mockImplementation(() => ({ lean: async () => { throw new Error('Offline'); } }));
  await assert.rejects(publicRegistration(google), /Offline/);
  await assert.rejects(admission({ provider: 'google', profile }), /Offline/);
  await assert.rejects(setPolicy('open', '0', actor), { status: 400 });
  await assert.rejects(setPolicy('open', 0, ''), { status: 403 });
  await assert.rejects(reviewRequest('invalid', 'approved', actor), { status: 400 });
  await assert.rejects(reviewRequest('a'.repeat(24), { $ne: 'pending' }, actor), { status: 400 });
});

test('approval uses a verified identity, serializes decisions and commits with studio activation', {
  skip: !process.env.STUDIO_AUDIT_MONGO_PORT && 'Requires a disposable local Mongo replica set',
}, async t => {
  const port = Number(process.env.STUDIO_AUDIT_MONGO_PORT);
  assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
  const database = 'audit_signup_' + randomBytes(8).toString('hex');
  Object.assign(process.env, google, { JWT_SECRET: randomBytes(32).toString('hex') });
  require('../saas/tenantModels').installTenantModels(mongoose);
  const { Account, OAuthFlow, Workspace, Membership, Invitation } = require('../saas/models');
  const { runInWorkspace } = require('../saas/tenantContext');
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/saas', require('../saas/routes'));
  await mongoose.connect('mongodb://127.0.0.1:' + port + '/' + database, { directConnection: true, serverSelectionTimeoutMS: 3000 });
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    for (const studio of await Workspace.find({}, 'databaseName').lean()) {
      assert.match(studio.databaseName, /^studio_[a-f0-9]{24}$/);
      await mongoose.connection.useDb(studio.databaseName, { useCache: true }).dropDatabase();
    }
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await once(server, 'listening');
  await Promise.all([Account, Workspace, Membership, OAuthFlow, RegistrationPolicy, RegistrationRequest].map(m => m.init()));
  async function call(path, body, status = 200) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/saas/' + path, {
      method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, data.msg || path);
    return data;
  }
  // Seed only the verified callback result. No network calls to an identity provider.
  async function ready(identity = profile, purpose = 'signup') {
    const ticket = randomBytes(32).toString('hex'), browserProof = randomBytes(32).toString('hex');
    await OAuthFlow.create({ provider: 'google', purpose, stateHash: digest(ticket), nonceHash: digest(browserProof),
      proofHash: digest(browserProof), ticketHash: digest(ticket), profile: identity, status: 'ready', expiresAt: new Date(Date.now() + 60000) });
    return { ticket, browserProof };
  }
  const complete = (body, status) => call('oauth/complete', body, status);
  assert.deepEqual(await getPolicy(), { mode: 'open', revision: 0 });
  const stale = await ready();
  const changes = await Promise.allSettled([setPolicy('paused', 0, actor), setPolicy('paused', 0, 'operator-2')]);
  assert.equal(changes.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(changes.find(result => result.status === 'rejected').reason.status, 409);
  const config = await call('config');
  assert.equal(config.enabled, false);
  assert.equal(config.authEnabled, true);
  assert.equal(config.oauth.google.enabled, true);
  const auth = createSocialAuth();
  await assert.rejects(auth.start('google', 'signup'), { status: 503 });
  assert.ok((await auth.start('google', 'login')).browserProof);
  await complete({ ...stale, ...details }, 403);
  await complete(await ready(profile, 'login'), 403);
  assert.equal(await Account.countDocuments(), 0);

  await setPolicy('approval', 1, actor);
  await assert.rejects(setPolicy('open', 1, actor), { status: 409 });
  const approval = await call('config');
  assert.equal(approval.approvalRequired, true);
  assert.equal(approval.signupMode, 'google');
  assert.equal(approval.enabled, true);
  assert.ok(!JSON.stringify(approval).includes(actor));
  await call('signup', {}, 403);
  const signup = await ready();
  const setup = await complete(signup);
  assert.ok(setup.approvalRequired && setup.needsWorkspace);
  await complete({ ...signup, ...details, browserProof: 'f'.repeat(64) }, 401);
  await complete({ ...signup, studioName: ' '.repeat(5) }, 400);
  assert.equal(await RegistrationRequest.countDocuments(), 0);
  const submitted = await Promise.all([signup, await ready(profile, 'login')].map(body =>
    complete({ ...body, ...details, email: 'untrusted@example.test', subject: 'forged', status: 'approved' })));
  assert.deepEqual(submitted, [{ pendingApproval: true }, { pendingApproval: true }]);
  await complete(signup, 401);
  assert.deepEqual(await complete(await ready()), { pendingApproval: true });
  assert.equal(await RegistrationRequest.countDocuments(), 1);
  assert.equal(await Account.countDocuments(), 0);
  assert.equal(await Workspace.countDocuments(), 0);
  const request = await RegistrationRequest.findOne().lean();
  assert.equal(request.email, profile.email);
  assert.equal(request.subjectHash, undefined);
  assert.equal(request.status, 'pending');
  const decisions = await Promise.allSettled([actor, 'operator-2'].map(id => reviewRequest(String(request._id), 'approved', id)));
  assert.equal(decisions.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(decisions.find(result => result.status === 'rejected').reason.status, 409);
  const accepted = decisions.find(result => result.status === 'fulfilled').value;
  assert.ok(accepted.reviewedAt && accepted.actorId && !accepted.subjectHash);
  assert.equal(await Account.countDocuments(), 0);
  for (const other of [{ ...profile, subject: 'another-subject' }, { ...profile, email: 'different@example.test' }]) {
    assert.equal((await complete(await ready(other))).approvalRequired, true);
  }
  // A failed transaction leaves the original approval available.
  const interrupted = t.mock.method(Membership, 'create', async () => { throw new Error('Interrupted'); });
  await complete({ ...await ready(), ...details }, 503);
  interrupted.mock.restore();
  assert.equal((await RegistrationRequest.findById(request._id)).status, 'approved');
  const session = await complete({ ...await ready(), ...details });
  assert.equal(session.user.email, profile.email);
  const consumed = await RegistrationRequest.findById(request._id).select('+subjectHash').lean();
  assert.equal(consumed.status, 'completed');
  for (const key of ['subjectHash', 'name', 'email', 'studioName']) assert.equal(consumed[key], undefined);

  const second = { ...profile, email: 'second@example.test', subject: 'google-user-2' };
  await complete({ ...await ready(second), ...details });
  const pending = await RegistrationRequest.findOne({ email: second.email });
  await setPolicy('open', 2, actor);
  assert.deepEqual(await complete(await ready(second)), { pendingApproval: true });
  await reviewRequest(String(pending._id), 'declined', actor);
  await assert.rejects(reviewRequest(String(pending._id), 'approved', actor), { status: 409 });
  await complete({ ...await ready(second), ...details }, 403);

  await setPolicy('approval', 3, actor);
  await RegistrationRequest.updateOne({ _id: pending._id }, { $set: { status: 'approved', expiresAt: new Date(0) } });
  assert.equal((await complete(await ready(second))).approvalRequired, true);
  assert.equal(await Account.countDocuments(), 1);

  // Existing Google members and invitation acceptance continue during a pause.
  await Workspace.updateOne({ _id: session.user.workspace.id },
    { $set: { planId: 'studio', seatLimit: 3, seatsReserved: 2 } });
  await setPolicy('paused', 4, actor);
  const returning = await complete(await ready(profile, 'login'));
  assert.equal(returning.user.workspace.id, session.user.workspace.id);
  const workspace = await Workspace.findById(session.user.workspace.id);
  await runInWorkspace(workspace, async () => {
    assert.equal(RegistrationRequest.findOne().model.db, mongoose.connection);
    const studio = mongoose.connection.useDb(workspace.databaseName, { useCache: true });
    assert.equal(studio.models.SaaSRegistrationRequest, undefined);
    assert.equal(studio.models.SaaSRegistrationPolicy, undefined);
  });
  const token = randomBytes(32).toString('hex');
  await Invitation.create({ workspaceId: workspace._id, role: 'staff', email: 'invited@example.test',
    tokenHash: digest(token), expiresAt: new Date(Date.now() + 60000) });
  const invited = await call('invitations/' + token + '/accept', { firstName: 'Invite', lastName: 'Test', password: randomBytes(20).toString('hex') });
  assert.equal(invited.user.workspaceRole, 'staff');
  assert.equal(await Workspace.countDocuments({ state: 'active' }), 1);
});
