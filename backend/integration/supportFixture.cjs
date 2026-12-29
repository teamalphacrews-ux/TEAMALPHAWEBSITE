// Test harness only. Owns a fresh local replica set, session keys and loopback server.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const path = require('node:path');
const { startRegistry } = require('../tests/platformRegistry');
const express = require('express');
const mongoose = require('mongoose');
const secret = () => randomBytes(32).toString('hex');
const dist = path.resolve(__dirname, '../../frontend/dist');

async function fixture(t, setup) {
  process.env.STUDIO_AI_SUPPORT_ENABLED = 'true';
  delete process.env.STUDIO_SUPPORT_AI_KEY;
  delete process.env.STUDIO_SUPPORT_AI_MODEL;
  await startRegistry(t);
  const app = express();
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;

  // Even a caller with integrations set in the shell cannot send a request.
  for (const name of Object.keys(process.env)) {
    if (/^(STUDIO_SUPPORT_AI|OPENAI|ANTHROPIC|CLOUDINARY|GOOGLE|RAZORPAY|SAAS_|SMTP|RESEND|MAIL)/.test(name)) delete process.env[name];
  }
  Object.assign(process.env, {
    NODE_ENV: 'test', FRONTEND_URL: base, API_PUBLIC_URL: base, JWT_SECRET: secret(), VAULT_SECRET: secret(),
    STUDIO_AI_SUPPORT_ENABLED: 'true', SAAS_ENABLED: 'true', SAAS_SIGNUP_ENABLED: 'true',
    SAAS_PLATFORM_ADMIN_EMAIL: 'admin@example.test', SAAS_GOOGLE_CLIENT_ID: 'test.apps.googleusercontent.com',
    SAAS_GOOGLE_CLIENT_SECRET: secret(), SAAS_GOOGLE_REDIRECT_URI: base + '/api/saas/oauth/google/callback',
  });
  const fetchLocal = global.fetch;
  t.after(() => { global.fetch = fetchLocal; });
  global.fetch = (url, options) => {
    assert.equal(new URL(url).origin, base, 'Only local support requests allowed');
    return fetchLocal(url, { ...options, redirect: 'error' });
  };
  const gate = require('../services/studioArchiveGate');
  gate.installWriteFence(mongoose);
  require('../saas/tenantModels').installTenantModels(mongoose);
  const { authLimit } = require('../saas/routes');
  const help = require('../saas/platformSupport');
  const models = require('../saas/models');
  const auth = require('../middleware/auth');
  const User = require('../models/User');
  const assistant = require('../saas/supportCore');
  const io = { to: () => ({ emit() {} }), emit() {} };
  app.set('io', io);
  // Optional local-only preview routes and restrictions cannot be mounted by server.js.
  if (setup) setup({ app, base, platformProof });
  app.use(express.json());
  app.use((req, _res, next) => { req.io = io; next(); });
  app.use('/api/platform', require('../saas/platform').createPlatformRouter({ authLimit }));
  app.use('/api', require('../saas/access').createWorkspaceMiddleware(), gate.middleware());
  app.use('/api/saas/help', help.createMemberRouter());
  app.use('/api/saas', require('../saas/routes'));
  // Same user projection and real auth middleware as backend/server.js.
  app.get('/api/auth/me', auth, async (req, res) => {
    const user = await User.findById(req.user.id).select('firstName lastName email role studioOwner moduleAccess workspaceDataVersion galleryTag cloudLink leadId createdAt updatedAt');
    res.json({ ...user.toObject(), ...require('../utils/moduleAccess').accessPayload(user),
      accountId: String(req.saas.account._id), workspaceRole: req.saas.membership.role,
      workspace: require('../saas/service').workspaceView(req.saas.workspace, req.saas.membership) });
  });
  app.use('/api/studio/security', require('../routes/studioSecurityRoutes'));
  app.use('/api/studio', require('../routes/studioPreferencesRoutes'), require('../routes/quoteWorkflowRoutes'), require('../routes/studioRoutes'));
  app.use('/api/project-support', require('../routes/projectSupportRoutes'));
  app.use('/api/invoices', require('../routes/invoiceRoutes'));
  app.use('/api/finance', require('../routes/financeRoutes'));
  app.use('/api/notifications', require('../routes/notificationRoutes'));
  app.use('/api/tasks', require('../routes/taskRoutes'));
  app.use('/api/leads', require('../routes/leadroutes'));
  app.use('/api', require('../routes/contactRoutes'));
  app.use('/api', (req, res) => res.status(404).json({ msg: 'Unsupported local API' }));
  app.use(express.static(dist));
  app.get('*', (_r, res) => res.sendFile(path.join(dist, 'index.html')));
  await Promise.all(Object.values(mongoose.connection.models).map(m => m.init()));
  const device = randomBytes(16).toString('hex');
  async function api(route, token, method = 'GET', body, status = 200) {
    const result = await fetch(base + '/api/saas/' + route, {
      method, headers: { 'X-Studio-Device': device, 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: body && JSON.stringify(body),
    });
    const data = await result.json();
    assert.equal(result.status, status, method + ' ' + route + ' status ' + result.status + ': ' + data.msg);
    return data;
  }
  async function studio(name, firstName) {
    const credentials = { email: firstName.toLowerCase() + '@example.test', password: secret() };
    const { token } = await api('signup', null, 'POST', {
      ...credentials, firstName, lastName: 'Shah', studioName: name,
    }, 201);
    for (const step of [1, 2]) await api('setup', token, 'PATCH', { step, details: {} });
    await api('setup/complete', token, 'POST', { details: {} });
    const session = await api('login', null, 'POST', credentials);
    const scope = { accountId: session.user.accountId, workspaceId: session.user.workspace.id };
    const me = await fetch(base + '/api/auth/me', { headers: { Authorization: 'Bearer ' + session.token } });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).studioOwner, true);
    const owner = await models.Membership.findOne(scope);
    assert.equal(owner.role, 'owner');
    return { session, scope };
  }
  async function staleSeat({ scope }) {
    const { workspaceId } = scope;
    await models.Workspace.updateOne({ _id: workspaceId }, { $set: { planId: 'studio', seatsReserved: 2, seatLimit: 2 } });
    const invite = await models.Invitation.create({
      workspaceId, role: 'staff', email: 'retired@example.test', tokenHash: secret(),
      state: 'pending', expiresAt: new Date(Date.now() - 600000),
    });
    return async () => ({
      invitation: (await models.Invitation.findById(invite.id)).state,
      reserved: (await models.Workspace.findById(workspaceId)).seatsReserved,
      members: await models.Membership.countDocuments({ workspaceId, state: 'active' }),
    });
  }
  async function platformProof() {
    const { digest } = require('../saas/socialAuth');
    const ticket = secret(), browserProof = secret();
    await models.OAuthFlow.create({ provider: 'google', purpose: 'platform', status: 'ready',
      stateHash: secret(), proofHash: digest(browserProof), ticketHash: digest(ticket), nonceHash: secret(),
      expiresAt: new Date(Date.now() + 120000), profile: {
        email: process.env.SAAS_PLATFORM_ADMIN_EMAIL, subject: 'localOperator', hostedDomain: 'example.test',
      } });
    return { ticket, browserProof };
  }
  return { base, api, studio, platformProof, staleSeat, Ticket: help.PlatformTicket, Issue: assistant.SupportIssue };
}

module.exports = { dist, fixture };
