const express = require('express');
const { validId, failure } = require('./access');
const { registrationMode, frontendOrigin } = require('./socialAuth');
const { createPlatformAuth } = require('./platformAuth');
const controls = require('./platformControls');

function createPlatformRouter({
  env = process.env, auth = createPlatformAuth({ env }), authLimit,
  metrics = require('./platformMetrics'), policy = require('./registrationPolicy'),
  support = require('./platformSupport'), access = require('./platformAccess'),
} = {}) {
  const router = express.Router();
  const handle = fn => async (req, res, next) => {
    try { await fn(req, res, next); }
    catch (error) {
      const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 503;
      res.status(status).json({ msg: error.status && status < 500 ? error.message : 'Platform data is temporarily unavailable. Please retry.' });
    }
  };
  const reply = fn => handle(async (req, res) => res.json(await fn(req)));
  router.use(handle((req, res, next) => {
    res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
    if (env.SAAS_ENABLED !== 'true' || (req.headers.origin && req.headers.origin !== frontendOrigin(env)))
      throw failure(403, 'Platform access is unavailable here.');
    if (req.method === 'POST' && !req.is('application/json')) throw failure(415, 'Use JSON for this request.');
    next();
  }));
  router.post('/start', authLimit, reply(() => auth.start()));
  router.post('/complete', authLimit, reply(req => auth.complete(req.body)));
  router.use(handle(async (req, res, next) => {
    req.operator = await auth.authenticate(req.headers.authorization);
    next();
  }));
  router.post('/logout', reply(async req => {
    await auth.logout(req.operator);
    return { signedOut: true };
  }));
  const publicPolicy = ({ mode, revision, updatedAt }) => ({ mode, revision, updatedAt, deployment: registrationMode(env) });
  router.get('/summary', reply(async () => {
    const now = new Date();
    const [overview, current, pending, tickets, requests] = await Promise.all([
      metrics.summary(), policy.getPolicy(),
      policy.RegistrationRequest.countDocuments({ status: 'pending', expiresAt: { $gt: now } }),
      support.PlatformTicket.countDocuments({ status: { $in: ['open','in_progress','waiting'] } }),
      policy.RegistrationRequest.find({ status: { $in: ['pending', 'approved', 'declined'] }, expiresAt: { $gt: now },
        updatedAt: { $gt: new Date(+now - 86400000) } }).select('name status updatedAt').sort({ updatedAt: -1 }).limit(20).lean(),
    ]);
    const events = { pending: 'Requested access', approved: 'Request approved', declined: 'Request declined' };
    const changes = requests.map(row => ({ name: row.name, event: events[row.status], at: row.updatedAt }));
    if (current.updatedAt && now - current.updatedAt < 86400000)
      changes.push({ name: 'Registration updated', event: { open: 'Open', paused: 'Paused', approval: 'Approval required' }[current.mode], at: current.updatedAt });
    const activity = [...changes, ...overview.activity].sort((a,b) => +new Date(b.at) - +new Date(a.at)).slice(0,20);
    return { ...overview, activity, pending, tickets, policy: publicPolicy(current), asOf: now };
  }));
  router.post('/policy', reply(async req => {
    const { mode, revision } = req.body;
    if (mode !== 'paused' && registrationMode(env) === 'closed') throw failure(409, 'Registration is disabled by the server configuration.');
    return publicPolicy(await policy.setPolicy(mode, revision, req.operator.actorId));
  }));
  router.get('/accounts', reply(req => metrics.accounts(req.query)));
  const details = async req => {
    const [account, studios] = await Promise.all([
      controls.accountView(req.params.id, req.operator), access.summary(req.params.id),
    ]);
    return { account, studios };
  };
  router.get('/accounts/:id', reply(async req => {
    const id = req.params.id;
    if (!validId(id)) throw failure(400, 'Invalid account.');
    const [history, current] = await Promise.all([metrics.history(id), details(req)]);
    return { history, ...current };
  }));
  router.post('/accounts/:id/status', reply(async req => {
    const version = await controls.changeStatus(req.params.id, req.operator, req.body || {});
    if (version != null) {
      try { req.app.get('io')?.disconnectAccountSessions?.(req.params.id.toLowerCase(), version); }
      catch { /* The committed version still invalidates HTTP requests and regular socket checks. */ }
    }
    return details(req);
  }));
  router.post('/accounts/:id/plan', reply(async req => {
    await controls.changePlan(req.params.id, req.operator, req.body || {});
    return details(req);
  }));
  router.post('/accounts/:id/days', reply(async req => {
    const { days, workspaceId, requestId, revision } = req.body;
    return { studio: await access.grant({ accountId: req.params.id, workspaceId, days, requestId, revision, actorId: req.operator.actorId }) };
  }));
  router.get('/requests', reply(async req => {
    const { status = 'pending', q = '', page = '1' } = req.query;
    if (!['pending','approved','declined'].includes(status) || typeof page !== 'string' ||
        !/^[1-9]\d{0,6}$/.test(page) || typeof q !== 'string' || q.length > 254)
      throw failure(400, 'Check the request filters.');
    const filter = { status, expiresAt: { $gt: new Date() } };
    if (q.trim()) {
      const match = new RegExp(q.trim().replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: match }, { email: match }, { studioName: match }];
    }
    const pageSize = 10;
    const [total, requests] = await Promise.all([
      policy.RegistrationRequest.countDocuments(filter),
      policy.RegistrationRequest.find(filter).select('name email studioName createdAt status expiresAt reviewedAt')
        .sort({ createdAt: -1, _id: -1 }).skip((+page - 1) * pageSize).limit(pageSize).lean(),
    ]);
    return { accounts: requests.map(({ _id, studioName, status, ...fields }) =>
      ({ id: String(_id), studio: studioName, state: status, ...fields })), total, page: +page, pageSize };
  }));
  router.post('/requests/:id', reply(async req => {
    const row = await policy.reviewRequest(req.params.id, req.body.decision, req.operator.actorId);
    return { status: row.status };
  }));
  router.get('/client-domains', reply(req => require('./portalSetup').pending(req.query)));
  router.get('/feedback', reply(req => require('./ownerFeedback').queue(req.query)));
  router.post('/feedback/:id', reply(req => require('./ownerFeedback').review(req.params.id, req.body, req.operator.actorId)));
  router.post('/feedback/:id/publication', reply(req => require('./ownerFeedback').publish(req.params.id, req.body, req.operator.actorId)));
  router.use('/help', support.createOperatorRouter());
  router.use((_req, res) => res.status(404).json({ msg: 'Unknown platform action.' }));
  return router;
}
module.exports = { createPlatformRouter };
