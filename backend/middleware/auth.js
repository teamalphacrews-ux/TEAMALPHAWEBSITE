const jwt = require("jsonwebtoken");
const { checkScheduleAccess } = require('../saas/scheduleAccess');
const modules = require("../utils/moduleAccess");

// Only an in-process request can be bound. No HTTP header or body field grants delegation.
// Native handlers still recheck the local user and all module and schedule permissions.
const delegatedRequests = new WeakMap();
function bindStudioAction(req, session, version) {
  delegatedRequests.set(req, {
    session, version, userId: String(session.membership.localUserId),
    path: req.originalUrl, method: req.method,
  });
}

function createAuth({
  User = require("../models/User"),
  env = process.env,
  verifySession = require('../services/studioSecurity').createSessionVerifier(),
} = {}) {
  return async function auth(req, res, next) {
    const grant = delegatedRequests.get(req);
    let identity, decoded, token;
    if (grant) {
      if (grant.path !== req.originalUrl || grant.method !== req.method ||
          req.saas !== grant.session || req.workspaceRole !== 'owner' ||
          String(req.saas.membership.localUserId) !== grant.userId)
        return res.status(403).json({ msg: 'Invalid connector scope.' });
      identity = { id: grant.userId };
    } else {
      token = req.header("x-auth-token");
      const authorization = req.headers?.authorization;
      if (
        !token &&
        typeof authorization === "string" &&
        authorization.startsWith("Bearer ")
      ) {
        token = authorization.slice(7).trim();
      }
      if (!token)
        return res.status(401).json({ msg: "No token, authorization denied" });

      try {
        decoded = jwt.verify(token, env.JWT_SECRET);
        if (
          !decoded.user ||
          typeof decoded.user.id !== "string" ||
          typeof decoded.user.role !== "string"
        ) {
          return res.status(401).json({ msg: "Token is not valid" });
        }
        identity = decoded.user;
      } catch {
        return res.status(401).json({ msg: "Token is not valid" });
      }
    }

    // First login now saves the administrator. Legacy virtual tokens require
    // a fresh login instead of bypassing saved-account role revocation.
    if (!/^[a-f\d]{24}$/i.test(identity.id))
      return res.status(401).json({ msg: "Token is not valid" });
    let current;
    try {
      current = await User.findById(identity.id).select("_id role email studioOwner moduleAccess accountDisabled +sessionVersion");
    } catch {
      return res
        .status(503)
        .json({
          msg: "Authentication is temporarily unavailable. Please try again.",
        });
    }
    if (!current || current.accountDisabled || typeof current.role !== "string" || !current.role) {
      return res.status(401).json({ msg: "Token is not valid" });
    }
    if (grant) {
      if (!modules.isStudioOwner(current) || (current.sessionVersion ?? 0) !== grant.version)
        return res.status(401).json({ msg: 'Reconnect this studio.' });
    } else {
      try {
        const session = await verifySession({ token, decoded, user: current, userAgent: req.headers?.['user-agent'], touch: false });
        if (session) req.sessionId = String(session._id);
      } catch (error) {
        return res.status(error.status === 401 ? 401 : 503).json({ msg: error.status === 401 ? error.message : 'Session checks are temporarily unavailable.' });
      }
    }
    // A valid signature proves who signed in, not that an old role or a
    // deleted account should retain access for the token's entire lifetime.
    req.user = { id: String(current._id), role: current.role, ...modules.accessPayload(current) };
    if (!modules.requestAllowed(req.user, req)) return res.status(403).json({ msg: 'Your account does not have access to this module.', code: 'MODULE_ACCESS_DENIED' });
    let hideCrew;
    try { hideCrew = checkScheduleAccess(req); }
    catch (error) {
      if (error.code !== 'PLAN_UPGRADE_REQUIRED') return next(error);
      const { message, code, feature, requiredPlan } = error;
      return res.status(error.status).json({ msg: message, message, code, feature, requiredPlan });
    }
    try { modules.assertOperationalWrite(req.user, req); }
    catch (error) { return res.status(error.status || 403).json({ msg: error.message, code: 'MODULE_ACCESS_DENIED' }); }
    if (req.user.role === 'admin') modules.installResponseProjection(req, res, hideCrew);
    return next();
  };
}

module.exports = createAuth();
module.exports.createAuth = createAuth;
module.exports.bindStudioAction = bindStudioAction;
