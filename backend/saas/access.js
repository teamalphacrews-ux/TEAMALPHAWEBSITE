const jwt = require('jsonwebtoken');
const { requirements, hasFeature } = require('./entitlements');
const { requiresSetup, allowedDuringSetup } = require('./setupAccess');
const { runInWorkspace } = require('./tenantContext');
const { accessStatus } = require('./plans');
const validId = id => typeof id === 'string' && /^[a-f\d]{24}$/i.test(id);
const failure = (status, message) => Object.assign(new Error(message), { status });
function readToken(req) {
  const value = req.headers?.authorization;
  // Scope the request with the same credential that the session verifier will check.
  return req.headers?.['x-auth-token'] || (typeof value === 'string' && value.startsWith('Bearer ') ? value.slice(7).trim() : undefined);
}
async function resolveSession(token, { models = require('./models'), env = process.env } = {}) {
  let decoded;
  try { decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] }); } catch { throw failure(401, 'Please sign in again.'); }
  return resolveWorkspaceIdentity(decoded, { models, env });
}

// Call only after verifying the browser signature or looking up a server-issued connector grant.
async function resolveWorkspaceIdentity(decoded, { models = require('./models'), env = process.env } = {}) {
  if (!decoded.workspaceId) return null;
  if (env.SAAS_ENABLED !== 'true' || !validId(decoded.workspaceId) || !validId(decoded.accountId) || !validId(decoded.user?.id)) throw failure(401, 'Workspace session is not valid.');
  const [account, workspace, membership] = await Promise.all([
    models.Account.findOne({ _id: decoded.accountId, state: 'active' }),
    models.Workspace.findOne({ _id: decoded.workspaceId, state: 'active' }),
    models.Membership.findOne({ workspaceId: decoded.workspaceId, accountId: decoded.accountId, state: 'active', localUserId: decoded.user.id }),
  ]);
  if (!account || !workspace || !membership) throw failure(401, 'Your access to this studio has ended.');
  // Password and platform access changes both retire previous sessions.
  if ((decoded.credentialVersion ?? 0) !== (account.credentialVersion ?? 0)) throw failure(401, 'Account access changed. Sign in again.');
  return { account, workspace, membership, decoded };
}
const isRead = method => ['GET', 'HEAD', 'OPTIONS'].includes(method);
function canDisconnectExpiredWhatsApp({ account, workspace, membership }) {
  if (account.state !== 'active' || account.frozen || workspace.state !== 'active' || requiresSetup(workspace) ||
      membership.state !== 'active' || membership.role !== 'owner' ||
      String(workspace.ownerAccountId) !== String(account._id) || String(membership.accountId) !== String(account._id) ||
      String(membership.workspaceId) !== String(workspace._id)) return false;
  return ['expired', 'cancelled'].includes(workspace.subscriptionStatus) ||
    (workspace.subscriptionStatus === 'trialing' && workspace.trialEndsAt != null &&
      new Date(workspace.trialEndsAt).getTime() <= Date.now());
}
function allowedWhileFrozen(method, path) {
  // The legacy calendar sync endpoint mutates events, including on HEAD via Express.
  if (method === 'DELETE' && path === '/api/integrations/muse') return true;
  if (isRead(method)) return !/^\/api\/calendar\/sync-now\/?$/i.test(path);
  // Allow only session maintenance and switching between existing memberships.
  return method === 'POST' && /^\/api\/(?:studio\/security\/(?:activity|logout)|saas\/workspaces\/[a-f\d]{24}\/switch)\/?$/i.test(path);
}
function workspaceIntegrationAllowed(method, path) {
  if (path === '/api/integrations/muse') return ['GET', 'POST', 'DELETE'].includes(method);
  if (method === 'POST' && /^\/api\/integrations\/muse\/requests\/[a-f0-9]{32}\/(approve|reject)$/.test(path)) return true;
  if (method === 'GET') return /^\/api\/integrations\/(?:gmail\/(?:status|messages(?:\/[a-zA-Z0-9_-]+)?)|assistants\/status)\/?$/.test(path);
  if (method === 'POST') return /^\/api\/integrations\/(?:gmail\/(?:connect|disconnect)|assistants\/(?:openai|claude)\/(?:test|draft|connection))\/?$/.test(path);
  return method === 'DELETE' && /^\/api\/integrations\/assistants\/(?:openai|claude)\/connection\/?$/.test(path);
}
function requestAllowed(role, method, path) {
  if (role === 'owner' || role === 'admin') return true;
  if (role !== 'staff') return false;
  // Membership grants are checked by auth. The chat router further restricts
  // channel membership, linked projects and mutations on individual messages.
  if (/^\/api\/team-chat(?:\/|$)/.test(path))
    return isRead(method) || ['POST', 'PATCH', 'DELETE'].includes(method);
  if (/^\/api\/(?:saas|auth\/(?:me|profile)|studio\/(?:devices|preferences|security\/(?:activity|logout)))\b/.test(path)) return true;
  if (/^\/api\/(?:admin-users|google-sheets|media|drive-gallery|integrations)\b/.test(path)) return false;
  if (/^\/api\/(?:finance|invoices)\b/.test(path)) return isRead(method);
  if (/^\/api\/studio\/(?:settings|security|backup|recovery|quotes|invoices|quote-templates)/.test(path)) return isRead(method) && path === '/api/studio/settings';
  if (isRead(method)) return true;
  return method !== 'DELETE' && /^\/api\/(?:calendar|tasks|photographers|project-support|notifications)\b/.test(path);
}
function requiredFeature(method, path) {
  if (method === 'GET' || method === 'HEAD') {
    if (/^\/api\/finance\/(?:overview|allocation)\/?$/i.test(path)) return 'financeReports';
    if (/^\/api\/finance\/monthly-performance\/?$/i.test(path)) return 'monthlyAnalytics';
    if (/^\/api\/notifications\/history\/?$/i.test(path)) return 'activityHistory';
  }
  if (method === 'POST' && /^\/api\/integrations\/assistants\/(?:openai|claude)\/(?:draft|test|connection)\/?$/i.test(path))
    return 'aiDrafting';
}

function createWorkspaceMiddleware({ models, env = process.env, onWorkspace = () => {} } = {}) {
  return async (req, res, next) => {
    if (/^\/api\/(?:quotes|public-invoices|enquiry-forms)\//.test(req.originalUrl || '')) return next();
    const token = readToken(req);
    if (!token) return next();
    try {
      const session = await resolveSession(token, { models, env });
      if (!session) return next();
      return enterWorkspace(session, req, res, next, onWorkspace, env);
    } catch (error) { return res.status(error.status || 503).json({ msg: error.status ? error.message : 'Workspace access is temporarily unavailable.' }); }
  };
}
// Delegated actions pass through the same plan, setup, freeze and workspace checks.
function enterWorkspace(session, req, res, next, onWorkspace = () => {}, env) {
  const { account, workspace, membership } = session;
  const path = req.originalUrl.split('?')[0];
  if (account.frozen && !allowedWhileFrozen(req.method, path))
    return res.status(403).json({ code: 'ACCOUNT_FROZEN', msg: 'Your account is frozen. You can view your studios but cannot make changes. Contact support for help.' });
  if (requiresSetup(workspace) && !allowedDuringSetup(req.method, path, membership.role))
    return res.status(409).json({ msg: 'Finish studio setup before opening the workspace.', code: 'STUDIO_SETUP_REQUIRED' });
  // Only explicitly tenant-scoped integration operations are available here.
  if (/^\/api\/(?:integrations|google-sheets|media|drive-gallery|gallery|chats|auth\/google)(?:\/|$)/i.test(path) && !workspaceIntegrationAllowed(req.method, path))
    return res.status(409).json({ msg: 'This integration is being prepared for independent studios. Your workspace data remains available.', code: 'SAAS_INTEGRATION_PENDING' });
  if (/^\/api\/admin-users/i.test(path)) return res.status(409).json({ msg: 'Manage studio members and invitations from Workspace & plan.' });
  if (!requestAllowed(membership.role, req.method, path)) return res.status(403).json({ msg: 'Your studio role does not allow this action.' });
  const status = accessStatus(workspace);
  // Permit only removal of the owner's local credential in a configured deployment.
  // Delegated requests never receive this exception.
  const disconnect = status === 'read_only' && req.method === 'POST' &&
    req.originalUrl === '/api/studio-connect/connection/disconnect' && env &&
    require('./metaRegistry').connectionMode(env) && canDisconnectExpiredWhatsApp(session);
  if (status === 'read_only' && !isRead(req.method) && !disconnect && !(req.method === 'DELETE' && path === '/api/integrations/muse') && !/^\/api\/(?:saas|auth|studio\/(?:devices|preferences|security\/(?:activity|logout)))(?:\/|$)/.test(path))
    return res.status(402).json({ msg: 'Your studio is read-only. Ask the owner to renew the monthly subscription.', code: 'SUBSCRIPTION_REQUIRED' });
  const feature = requiredFeature(req.method, path);
  if (feature && !hasFeature(workspace, feature))
    return res.status(403).json({ code: 'PLAN_UPGRADE_REQUIRED', feature, requiredPlan: requirements[feature], msg: 'This feature requires Studio X Pro.' });
  req.saas = session;
  req.workspaceRole = membership.role;
  return runInWorkspace(workspace, () => { onWorkspace(workspace); return next(); });
}
module.exports = { createWorkspaceMiddleware, resolveSession, resolveWorkspaceIdentity, enterWorkspace, requestAllowed, readToken, validId, failure,
  canDisconnectExpiredWhatsApp };
