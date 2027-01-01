'use strict';

const { parseShareWorkspaceId } = require('./publicTokens');
const { currentWorkspace } = require('./tenantContext');
const { requiresSetup } = require('./setupAccess');

const unavailable = () => Object.assign(new Error('Check the verified client portal configuration.'), { status: 503 });
const primaryHosts = ['studioxos.com', 'teamalpha.photography', 'team-alpha-d64k.onrender.com', 'team-alpha-studio.onrender.com'];
const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// Only an operator who has verified the dedicated host may add it. An array
// of pairs lets us reject duplicate workspace IDs instead of silently taking
// the last JSON object property. Do not read Host, forwarded headers or forms.
function directory(env) {
  const byOrigin = new Map(), byWorkspace = new Map();
  if (env.SAAS_ENABLED !== 'true' || !env.SAAS_VERIFIED_CLIENT_PORTALS) return { byOrigin, byWorkspace };
  try {
    const entries = JSON.parse(env.SAAS_VERIFIED_CLIENT_PORTALS);
    const reserved = [...primaryHosts, new URL(env.FRONTEND_URL).hostname];
    if (env.API_PUBLIC_URL) reserved.push(new URL(env.API_PUBLIC_URL).hostname);
    if (!Array.isArray(entries)) throw unavailable();
    for (const pair of entries) {
      if (!Array.isArray(pair) || pair.length !== 2) throw unavailable();
      const [id, origin] = pair;
      if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id) || typeof origin !== 'string' ||
          byWorkspace.has(id) || byOrigin.has(origin)) throw unavailable();
      const url = new URL(origin);
      const host = url.hostname;
      if (url.protocol !== 'https:' || origin !== url.origin || url.port || host.length > 253 ||
          !/\.[a-z]{2,63}$/.test(host) || !host.split('.').every(label => dnsLabel.test(label)) ||
          /\.(?:localhost|local|internal|home|lan|invalid|onion|arpa)$/.test(host) ||
          reserved.some(name => host === name || host.endsWith('.' + name) || name.endsWith('.' + host)))
        throw unavailable();
      byOrigin.set(origin, id);
      byWorkspace.set(id, origin);
    }
  } catch { throw unavailable(); }
  return { byOrigin, byWorkspace };
}

function verifiedOrigin(token, env = process.env) {
  const workspace = currentWorkspace();
  if (!workspace) return;
  const origin = directory(env).byWorkspace.get(workspace._id);
  if (origin && (workspace.state !== 'active' || requiresSetup(workspace) ||
      (token !== undefined && parseShareWorkspaceId(token) !== workspace._id))) throw unavailable();
  return origin;
}

// These are the public handlers registered by publicQuoteRoutes,
// publicProjectRoutes, publicInvoiceRoutes and invoicePayments only.
const quoteGet = ['', '/project', '/messages'];
const quotePost = ['/approval-code', '/accept', '/request-changes', '/messages', '/contract/code', '/contract/sign', '/planner', '/crew-brief'];
const payments = ['/payments/order', '/payments/verify'];
function permits(path, method, id) {
  const match = /^\/api\/(quotes|public-invoices)\/([^/]+)(.*)$/.exec(path);
  if (!match || parseShareWorkspaceId(match[2]) !== id) return false;
  const quote = match[1] === 'quotes', suffix = match[3];
  if (method === 'GET') return quote ? quoteGet.includes(suffix) : suffix === '';
  return method === 'POST' && (payments.includes(suffix) || (quote && quotePost.includes(suffix)));
}

// Parse at startup. A malformed opt-in must never become a partially trusted
// set of origins. The usual workspace, token hash and revocation checks still
// execute after CORS. No portal may use the account CORS or realtime policy.
function createPortalPolicy(env = process.env) {
  const { byOrigin } = directory(env);
  const matches = origin => byOrigin.has(origin);
  function guard(req, res, next) {
    const origin = req.headers.origin;
    if (!matches(origin)) return next();
    const preflight = req.method === 'OPTIONS';
    const method = preflight ? req.headers['access-control-request-method'] : req.method;
    const requested = req.headers['access-control-request-headers'];
    const credentials = ['cookie', 'authorization', 'proxy-authorization', 'x-auth-token', 'x-studio-device'];
    res.vary('Origin');
    res.set('Cache-Control', 'no-store');
    if (!permits(req.path, method, byOrigin.get(origin)) ||
        credentials.some(key => req.headers[key] != null) ||
        (requested && !requested.split(',').every(name => /^(accept|content-type)$/i.test(name.trim()))) ||
        (!preflight && method === 'POST' && !req.is('application/json'))) return res.status(403).end();
    res.set('Access-Control-Allow-Origin', origin);
    if (preflight) {
      res.vary('Access-Control-Request-Method');
      res.vary('Access-Control-Request-Headers');
      res.set('Access-Control-Allow-Methods', method);
      res.set('Access-Control-Allow-Headers', 'Accept, Content-Type');
      return res.status(204).end();
    }
    return next();
  }
  return { guard, matches };
}
module.exports = { createPortalPolicy, verifiedOrigin };
