const crypto = require("crypto");
const mongoose = require("mongoose");
const { calendarCredential, storageKey } = require("./calendarCredentials");
const { currentWorkspace } = require("../saas/tenantContext");
const { calendarToken, activeCalendarOwner, attachCalendar } = require("../saas/calendarConnection");

const HANDOFF_MS = 2 * 60 * 1000;
const STATE_MS = 10 * 60 * 1000;
const validNonce = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const digest = (value) =>
  crypto.createHash("sha256").update(value).digest("hex");
const fail = (status = 400) =>
  Object.assign(
    new Error(
      "Google connection could not be verified. Please start again from the studio calendar.",
    ),
    { status },
  );

function nonceModel() {
  if (mongoose.models.OAuthStateNonce) return mongoose.models.OAuthStateNonce;
  const schema = new mongoose.Schema({
    _id: String,
    kind: { type: String, enum: ["handoff", "state"], required: true },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    browserHash: String,
    codeVerifier: String,
    expiresAt: { type: Date, required: true },
  });
  // Authentication always checks expiresAt explicitly: TTL is cleanup only.
  // The built-in unique _id index provides atomic single use on every instance.
  schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  return mongoose.model("OAuthStateNonce", schema);
}

function createOAuthStateService({
  store = nonceModel(),
  User = require("../models/User"),
  moduleId = "calendar",
  authorize = () => true,
  now = Date.now,
  randomBytes = crypto.randomBytes,
} = {}) {
  const random = () => randomBytes(32).toString("hex");
  async function admin(userId) {
    if (typeof userId !== "string" || !/^[a-f\d]{24}$/i.test(userId))
      throw fail(403);
    const user = await User.findOne({ _id: userId, role: "admin" });
    if (!user || user.accountDisabled || user.role !== "admin" || !require("./moduleAccess").hasModule(user, moduleId) || !(await authorize(userId))) throw fail(403);
    return user;
  }
  async function issue(identity) {
    if (identity?.role !== "admin") throw fail(403);
    const user = await admin(identity.id);
    const ticket = random();
    await store.create({
      _id: digest(ticket),
      kind: "handoff",
      userId: user._id,
      expiresAt: new Date(now() + HANDOFF_MS),
    });
    return ticket;
  }
  async function begin(ticket) {
    if (!validNonce(ticket)) throw fail();
    const handoff = await store.findOneAndDelete({
      _id: digest(ticket),
      kind: "handoff",
      expiresAt: { $gt: new Date(now()) },
    });
    if (!handoff) throw fail();
    const user = await admin(String(handoff.userId));
    const state = random();
    const browser = random();
    const codeVerifier = randomBytes(32).toString("base64url");
    const codeChallenge = crypto
      .createHash("sha256")
      .update(codeVerifier)
      .digest("base64url");
    await store.create({
      _id: digest(state),
      kind: "state",
      userId: user._id,
      browserHash: digest(browser),
      codeVerifier,
      expiresAt: new Date(now() + STATE_MS),
    });
    return { state, browser, codeChallenge, userId: String(user._id) };
  }
  async function consume(state, browser) {
    if (!validNonce(state) || !validNonce(browser)) throw fail();
    // A wrong browser cannot consume another browser's valid authorization.
    const record = await store.findOneAndDelete({
      _id: digest(state),
      kind: "state",
      browserHash: digest(browser),
      expiresAt: { $gt: new Date(now()) },
    });
    if (!record) throw fail();
    if (
      typeof record.codeVerifier !== "string" ||
      !/^[A-Za-z0-9._~-]{43,128}$/.test(record.codeVerifier)
    )
      throw fail();
    const user = await admin(String(record.userId));
    return { userId: String(user._id), codeVerifier: record.codeVerifier };
  }
  return { issue, begin, consume };
}

function configuredUrl(value, env) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw fail(503);
  }
  const local =
    env.NODE_ENV !== "production" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && local))
  )
    throw fail(503);
  return url;
}
function configuration(env) {
  const commercial = Boolean(currentWorkspace());
  if (env.SAAS_ENABLED === 'true' && !commercial) throw fail(403);
  if (commercial) storageKey(env);
  const provider = commercial ? require("../saas/socialAuth").providerConfig("google", env) : null;
  if (commercial && (env.SAAS_ENABLED !== "true" || !provider)) throw fail(503);
  const clientId = commercial ? provider.clientId : env.GOOGLE_CLIENT_ID;
  const clientSecret = commercial ? provider.clientSecret : env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw fail(503);
  const redirect = configuredUrl(commercial ? provider.redirectUri : env.GOOGLE_REDIRECT_URI, env);
  if (
    redirect.pathname !== (commercial ? "/api/saas/oauth/google/callback" : "/api/auth/google/callback") ||
    redirect.search ||
    redirect.hash
  )
    throw fail(503);
  const frontend = configuredUrl(env.FRONTEND_URL, env);
  const secure = redirect.protocol === "https:";
  return {
    clientId, clientSecret, redirectUri: redirect.href,
    beginUrl: new URL("/api/auth/google/begin", redirect).href,
    frontendOrigin: frontend.origin,
    cookieName: secure ? "__Host-ta_google_oauth" : "ta_google_oauth",
    cookie: {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: "/",
      maxAge: STATE_MS,
    },
  };
}
function browserCookie(req, name) {
  const header = req.headers?.cookie;
  if (typeof header !== "string" || header.length > 8192) return null;
  const entries = header
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(name + "="));
  if (entries.length !== 1) return null;
  const value = entries[0].slice(name.length + 1);
  return validNonce(value) ? value : null;
}

function createGoogleOAuthHandlers({
  User = require("../models/User"),
  store,
  env = process.env,
  now,
  randomBytes,
  authorizeOwner = (workspace, id) => activeCalendarOwner(workspace, id, undefined, { connecting: true }),
  makeClient,
  getGoogleEmail,
  getGoogleProfile,
  attach = attachCalendar,
  onConnected = async () => {},
} = {}) {
  const state = createOAuthStateService({
    User,
    authorize: id => currentWorkspace() ? authorizeOwner(currentWorkspace(), id) : true,
    ...(store ? { store } : {}),
    ...(now ? { now } : {}),
    ...(randomBytes ? { randomBytes } : {}),
  });
  const client = (config) =>
    makeClient
      ? makeClient(config)
      : new (require("googleapis").google.auth.OAuth2)(
          config.clientId,
          config.clientSecret,
          config.redirectUri,
        );
  const prepare = (res) => {
    res.set("Cache-Control", "no-store");
    res.set("Referrer-Policy", "no-referrer");
  };
  const failedRedirect = (res, reason = 'error') => {
    try {
      res.redirect(
        configuredUrl(env.FRONTEND_URL, env).origin +
          "/admin/calendar?sync=" + reason,
      );
    } catch {
      res
        .status(503)
        .json({
          msg: "Google Calendar connection is unavailable. Please contact the studio administrator.",
        });
    }
  };
  return {
    start: async (req, res) => {
      prepare(res);
      try {
        const config = configuration(env);
        const ticket = await state.issue(req.user);
        res.json({ url: config.beginUrl + "?ticket=" + calendarToken(ticket) });
      } catch (error) {
        res
          .status(error.status || 503)
          .json({
            msg:
              error.status === 403
                ? "Use a saved studio administrator account to connect Google Calendar."
                : "Google Calendar connection is unavailable. Please try again from the studio calendar.",
          });
      }
    },
    begin: async (req, res, ticket = req.query?.ticket) => {
      prepare(res);
      try {
        const config = configuration(env);
        const flow = await state.begin(ticket);
        const url = client(config).generateAuthUrl({
          access_type: "offline",
          prompt: "consent",
          scope: [
            currentWorkspace() ? "https://www.googleapis.com/auth/calendar.events.owned" : "https://www.googleapis.com/auth/calendar.events",
            "https://www.googleapis.com/auth/userinfo.email",
          ],
          state: calendarToken(flow.state),
          code_challenge_method: "S256",
          code_challenge: flow.codeChallenge,
        });
        // Top-level API navigation allows first-party binding on Safari without
        // requiring third-party cookies in the frontend's authenticated fetch.
        res.cookie(config.cookieName, flow.browser, config.cookie);
        res.redirect(url);
      } catch {
        failedRedirect(res);
      }
    },
    callback: async (req, res, nonce = req.query?.state) => {
      prepare(res);
      try {
        const config = configuration(env);
        const browser = browserCookie(req, config.cookieName);
        const flow = await state.consume(nonce, browser);
        const clearOptions = { ...config.cookie };
        delete clearOptions.maxAge;
        res.clearCookie(config.cookieName, clearOptions);
        const code = req.query?.code;
        if (
          req.query?.error ||
          typeof code !== "string" ||
          !code ||
          code.length > 4096
        )
          throw fail();
        const oauth = client(config);
        // google-auth-library maps codeVerifier to the token endpoint's
        // code_verifier field; generateAuthUrl accepts code_challenge above.
        const { tokens } = await oauth.getToken({
          code,
          codeVerifier: flow.codeVerifier,
          redirect_uri: config.redirectUri,
        });
        if (
          !tokens ||
          typeof tokens.access_token !== "string" ||
          !tokens.access_token
        )
          throw fail();
        oauth.setCredentials(tokens);
        const scopes = typeof tokens.scope === "string"
          ? tokens.scope.split(/\s+/)
          : (await oauth.getTokenInfo(tokens.access_token)).scopes;
        const accepted = ["https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/calendar"];
        if (currentWorkspace()) accepted.push("https://www.googleapis.com/auth/calendar.events.owned");
        if (!Array.isArray(scopes) || !scopes.some(scope => accepted.includes(scope))) throw fail();
        const profile = getGoogleProfile ? await getGoogleProfile(oauth)
          : getGoogleEmail ? { email: await getGoogleEmail(oauth) }
          : (await require("googleapis").google.oauth2({ version: "v2", auth: oauth }).userinfo.get()).data;
        const email = profile.email?.trim().toLowerCase();
        if (currentWorkspace() && (typeof profile.id !== 'string' || !profile.id || profile.id.length > 255)) throw fail();
        if (
          typeof email !== "string" ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        )
          throw fail();
        const update = {
          googleAccessToken: calendarCredential(tokens.access_token, flow.userId, "access", "seal", env),
          googleTokenExpiry: Number.isFinite(tokens.expiry_date)
            ? new Date(tokens.expiry_date)
            : null,
          googleEmail: email,
        };
        const hasRefreshToken = typeof tokens.refresh_token === "string" && Boolean(tokens.refresh_token);
        if (hasRefreshToken)
          update.googleRefreshToken = calendarCredential(tokens.refresh_token, flow.userId, "refresh", "seal", env);
        // Recheck authority atomically after the provider round trip as well.
        // A refresh token from another Google account must never be reused.
        const accountFilter = { _id: flow.userId, role: "admin", accountDisabled: { $ne: true } };
        if (currentWorkspace()) {
          if (!(await authorizeOwner(currentWorkspace(), flow.userId))) throw fail(403);
          accountFilter.studioOwner = true;
          // attach() verifies the immutable provider subject, including on reconnect.
        }
        if (!hasRefreshToken) {
          accountFilter.googleEmail = email;
          accountFilter.googleRefreshToken = { $type: "string", $ne: "" };
        }
        const user = currentWorkspace() ? await attach(User, accountFilter, update, profile.id) : await User.findOneAndUpdate(
          accountFilter,
          { $set: update },
          { new: true, projection: "+googleAccessToken +googleRefreshToken" },
        );
        if (!user) throw fail(403);
        await onConnected(user, req);
        res.redirect(config.frontendOrigin + "/admin/calendar?sync=success");
      } catch (error) {
        failedRedirect(res, ['calendar_in_use', 'calendar_changed'].includes(error.code) ? error.code : 'error');
      }
    },
  };
}

module.exports = {
  createOAuthStateService,
  createGoogleOAuthHandlers,
  browserCookie,
  configuration,
  HANDOFF_MS,
  STATE_MS,
};
