// STUDIO_AUDIT_MONGOD=/absolute/path/to/mongod node --test tests/saas-platform-router.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { startRegistry } = require('./platformRegistry');
const { Account, Workspace, Membership, OAuthFlow, PlatformSession } = require('../saas/models');
const { authLimit } = require('../saas/routes');
const { createPlatformRouter } = require('../saas/platform');
const { createSocialAuth, digest, publicRegistration } = require('../saas/socialAuth');
const registration = require('../saas/registrationPolicy');
const { record } = require('../saas/platformHistory');
const secret = () => randomBytes(32).toString('hex');

test('platform routes isolate commercial operators, protect registration and revoke access', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'requires a local mongod executable', timeout: 45000,
}, async t => {
  await startRegistry(t);
  const env = {
    NODE_ENV: 'test', FRONTEND_URL: 'http://127.0.0.1:4173', SAAS_ENABLED: 'true',
    SAAS_SIGNUP_ENABLED: 'google', SAAS_PLATFORM_ADMIN_EMAIL: 'admin@example.test',
    SAAS_GOOGLE_CLIENT_ID: 'example.apps.googleusercontent.com',
    SAAS_GOOGLE_CLIENT_SECRET: 'internal-only', JWT_SECRET: secret(),
    SAAS_GOOGLE_REDIRECT_URI: 'http://127.0.0.1:4173/api/saas/oauth/google/callback',
  };
  const app = express();
  app.use(express.json());
  app.use('/api/platform', createPlatformRouter({ env, authLimit }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const call = async (path, token, body, status = 200, extra = {}) => {
    const response = await fetch(origin + '/api/platform/' + path, {
      method: body ? 'POST' : 'GET', redirect: 'error',
      headers: { Origin: env.FRONTEND_URL, 'Content-Type': 'application/json',
        ...(token && { Authorization: 'Bearer ' + token }), ...extra },
      ...(body && { body: JSON.stringify(body) }),
    });
    assert.equal(response.status, status, path + ' returned ' + response.status);
    assert.match(response.headers.get('cache-control'), /private, no-store/);
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    const data = await response.json();
    assert.doesNotMatch(JSON.stringify(data), /internal-only|actorId|databaseName|oauthSubject|passwordHash|subjectHash|proofHash|ticketHash|razorpaySubscriptionId|platformCodeHash/);
    return data;
  };

  // The verified result is synthetic. No calls to Google or a mail service.
  const issue = async (overrides = {}) => {
    const ticket = secret(), browserProof = secret();
    await OAuthFlow.create({
      purpose: 'platform', provider: 'google', status: 'ready', stateHash: secret(),
      proofHash: digest(browserProof), ticketHash: digest(ticket), nonceHash: secret(),
      expiresAt: new Date(Date.now() + 300000), profile: {
        subject: 'internal-only', email: env.SAAS_PLATFORM_ADMIN_EMAIL, hostedDomain: 'example.test',
      },
      ...overrides,
    });
    return { ticket, browserProof };
  };

  const account = await Account.create({ firstName: 'Demo', lastName: 'Member', email: 'demo@example.test',
    passwordHash: 'internal-only', oauthProvider: 'google', oauthSubject: 'internal-only' });
  const studio = await Workspace.create({ name: 'Demo Studio', ownerAccountId: account._id, state: 'active', setupStep: 1,
    trialEndsAt: new Date(Date.now() + 86400000), slug: 'sample', databaseName: 'internal-only' });
  const localUserId = new mongoose.Types.ObjectId();
  await Membership.create({ accountId: account._id, workspaceId: studio._id, role: 'owner', localUserId });
  const workspaceToken = jwt.sign({ user: { id: String(localUserId), role: 'admin' },
    accountId: String(account._id), workspaceId: String(studio._id) }, env.JWT_SECRET);
  const detail = 'accounts/' + account._id;
  for (const path of ['summary', 'accounts', 'requests', detail, 'help/tickets']) {
    await call(path, null, null, 401);
    await call(path, workspaceToken, null, 401);
  }
  await call('policy', workspaceToken, { mode: 'paused', revision: 0 }, 401);
  await call(detail + '/days', workspaceToken, {}, 401);
  await call('start', null, {}, 403, { Origin: 'https://untrusted.example' });
  await call('start', null, {}, 415, { 'Content-Type': 'text/plain' });
  const start = await call('start', null, {});
  const url = new URL(start.authorizationUrl);
  assert.equal(url.hostname, 'accounts.google.com');
  assert.ok(await OAuthFlow.exists({ provider: 'google', purpose: 'platform', status: 'pending',
    proofHash: digest(start.browserProof), stateHash: digest(url.searchParams.get('state')) }));

  for (const invalid of [{ purpose: 'login' }, { purpose: 'signup' }, { provider: 'apple' }, { expiresAt: new Date(0) }]) {
    await call('complete', null, await issue(invalid), 401);
  }
  await call('complete', null, await issue({ profile: {
    email: 'another@example.test', subject: 'other', hostedDomain: 'example.test',
  } }), 403);
  const proof = await issue();
  await call('complete', null, { ...proof, browserProof: secret() }, 401);
  await assert.rejects(createSocialAuth({ env }).complete(proof, {}), { status: 401 });
  assert.equal(await PlatformSession.countDocuments(), 0);
  const { token } = await call('complete', null, proof);
  assert.match(token, /^[0-9a-f]{64}$/);
  await call('complete', null, proof, 401);
  assert.equal(await PlatformSession.countDocuments(), 1);
  assert.ok(await PlatformSession.exists({ _id: digest(token) }));
  assert.equal(await PlatformSession.exists({ _id: token }), null);

  const now = Date.now();
  await record(String(account._id), now, { login: true, heartbeat: true });
  const overview = await call('summary', token);
  assert.deepEqual([overview.registered, overview.activeNow, overview.pending], [1, 1, 0]);
  assert.deepEqual(overview.setup, { total: 1, completed: 0 });
  assert.ok(overview.activity.some(row => row.name === 'Demo Member' && row.event === 'Signed in'));
  assert.equal(overview.policy.deployment, 'google');
  assert.equal(overview.policy.mode, 'open');
  const directory = await call('accounts?active=true&q=Demo', token);
  assert.equal(directory.total, 1);
  assert.equal(directory.accounts[0].studio, 'Demo Studio');
  assert.equal(directory.accounts[0].id, String(account._id));
  const { history, studios } = await call(detail, token);
  assert.equal(history.lastLoginAt, new Date(now).toISOString());
  assert.equal(history.daily.reduce((sum, row) => sum + row.activeMinutes, 0), 1);
  assert.equal(studios.length, 1);
  await call('accounts/invalid', token, null, 400);
  await call('accounts/' + new mongoose.Types.ObjectId(), token, null, 404);
  const grant = { days: 3, workspaceId: studios[0].workspaceId, requestId: randomUUID(), revision: studios[0].revision };
  const updated = await call(detail + '/days', token, grant);
  assert.equal(updated.studio.grants[0].days, 3);
  assert.equal((await call(detail + '/days', token, grant)).studio.grants.length, 1);

  const approval = await call('policy', token, { mode: 'approval', revision: 0 });
  assert.equal(approval.revision, 1);
  assert.deepEqual(await publicRegistration(env), { signupMode: 'google', approvalRequired: true });
  await call('policy', token, { mode: 'paused', revision: 0 }, 409);
  await registration.admission({ provider: 'google', profile: {
    email: 'new@example.test', subject: 'internal-only',
  } }, { name: 'Applicant', studioName: 'Sample Studio' });
  assert.equal((await call('summary', token)).pending, 1);
  const queue = await call('requests?status=pending', token);
  assert.equal(queue.total, 1);
  const review = 'requests/' + queue.accounts[0].id;
  await call(review, workspaceToken, { decision: 'approved' }, 401);
  assert.deepEqual(await call(review, token, { decision: 'approved' }), { status: 'approved' });
  await call(review, token, { decision: 'declined' }, 409);
  assert.equal((await call('summary', token)).pending, 0);
  const paused = await call('policy', token, { mode: 'paused', revision: 1 });
  assert.equal((await publicRegistration(env)).signupMode, 'closed');
  env.SAAS_SIGNUP_ENABLED = 'false';
  await call('policy', token, { mode: 'open', revision: paused.revision }, 409);
  env.SAAS_SIGNUP_ENABLED = 'google';
  await call('policy', token, { mode: 'open', revision: paused.revision });
  assert.equal((await publicRegistration(env)).signupMode, 'google');

  assert.deepEqual(await call('logout', token, {}), { signedOut: true });
  await call('summary', token, null, 401);
  const other = await call('complete', null, await issue());
  await PlatformSession.deleteOne({ _id: digest(other.token) });
  await call('accounts', other.token, null, 401);
  await call('policy', other.token, { mode: 'paused', revision: 3 }, 401);
  assert.equal((await registration.getPolicy()).mode, 'open');
});
