'use strict';

const { randomBytes, createHash, randomInt } = require('node:crypto');
const { graphAssets } = require('./metaAssets');

// Verified against the Graph versions and Embedded Signup v4 references on
// 2026-12-29. Supply a transport explicitly. There is NO global fetch fallback.
const GRAPH_VERSION = 'v25.0';
const DASHBOARD_GRAPH_VERSION = 'v27.0';
// Operator-confirmed dashboard test sender, owner, account and second listener.
// This is a fixed QA exception. There is no configurable list of live senders.
const DASHBOARD_DIGEST = '2b2ead8e444d03f64f283f2c68658732a4f5247827476e9f6ebf0c65b58b64ba';
const SIGNUP_VERSION = 'v4';
const REQUIRED = ['whatsapp_business_management', 'whatsapp_business_messaging'];
const DIGITS = /^\d{5,30}$/;
const clean = (value, max) => typeof value === 'string' && value.length <= max &&
  !!value.trim() && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
const id = value => typeof value === 'string' && DIGITS.test(value);
const error = (code, message, status = 400, ambiguous = false) =>
  Object.assign(new Error(message), { code: 'META_' + code, status, ambiguous });
const unavailable = (ambiguous = false) => error('UNAVAILABLE', 'Meta could not confirm the request.', 502, ambiguous);
const invalid = () => error('INPUT', 'Check the WhatsApp message, sender and recipient.');
const invalidAccess = () => error('REVOKED', 'Meta access is missing or expired. Reconnect this studio.', 403);
const mismatch = () => error('OWNERSHIP', 'The selected account or phone does not belong to this business.', 409);
const validToken = value => clean(value, 10000) && /^[\x21-\x7e]+$/.test(value);
const validPin = value => typeof value === 'string' && /^\d{6}$/.test(value);

function grantExpiry(grant, lifetime, started, now) {
  let earliest = null;
  for (const [seconds, base] of [[lifetime, started], [grant.expires_at, 0], [grant.data_access_expires_at, 0]]) {
    if (seconds == null || seconds === 0) continue; // Meta uses 0 for non-expiring grants.
    if (!Number.isSafeInteger(seconds) || seconds < 0) throw invalidAccess();
    const deadline = base + seconds * 1000;
    if (!Number.isSafeInteger(deadline) || deadline <= now) throw invalidAccess();
    earliest = earliest == null ? deadline : Math.min(earliest, deadline);
  }
  return earliest;
}

function outbound({ to, type, text, template, replyTo, mediaId, filename, caption, buttons }) {
  const body = { messaging_product: 'whatsapp', recipient_type: 'individual', type };
  if (typeof to !== 'string') throw invalid();
  if (/^\+?[1-9]\d{6,14}$/.test(to)) body.to = to.replace(/^\+/, '');
  else if (/^[A-Z]{2}\.(?:ENT\.)?[A-Za-z0-9]{1,128}$/.test(to)) body.recipient = to;
  else throw invalid();
  if (replyTo != null) {
    if (typeof replyTo !== 'string' || !/^[A-Za-z0-9._=:+/-]{1,300}$/.test(replyTo)) throw invalid();
    body.context = { message_id: replyTo };
  }
  if (type === 'text') {
    if (!clean(text, 4096)) throw invalid();
    body.text = { preview_url: false, body: text };
  } else if (type === 'template') {
    const { name, language, parameters = [] } = template || {};
    if (!clean(name, 512) || !/^[a-z0-9_]+$/.test(name) || !clean(language, 8) ||
      !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language) || !Array.isArray(parameters) ||
      parameters.length > 20 || parameters.some(p => !clean(p, 1024))) throw invalid();
    body.template = { name, language: { code: language } };
    if (parameters.length) body.template.components = [{
      type: 'body', parameters: parameters.map(value => ({ type: 'text', text: value })),
    }];
  } else if (['audio', 'video', 'image', 'document'].includes(type)) {
    // Existing authorized Meta media IDs only. Never forward arbitrary links.
    if (!id(mediaId) || (caption != null && (type === 'audio' || !clean(caption, 1024))) ||
        (filename != null && (type !== 'document' || !clean(filename, 120) || /[\\/]/.test(filename)))) throw invalid();
    body[type] = { id: mediaId, ...(caption && { caption }), ...(filename && { filename }) };
  } else if (type === 'interactive') {
    if (!clean(text, 1024) || !Array.isArray(buttons) || buttons.length < 1 || buttons.length > 3 ||
      buttons.some(b => !clean(b?.id, 256) || !clean(b.title, 20)) ||
      new Set(buttons.map(b => b.id)).size !== buttons.length) throw invalid();
    body.interactive = { type: 'button', body: { text }, action: {
      buttons: buttons.map(({ id, title }) => ({ type: 'reply', reply: { id, title } })),
    } };
  } else throw invalid();
  return body;
}

// Keep request construction shared by the adapter and local simulator. The
// integration router never accepts a URL, credentials or transport from users.
function createGraphAdapter({ transport, appId, appSecret, clock = Date.now, dashboardEnv, subscriber = false } = {}) {
  if (typeof transport !== 'function') throw error('TRANSPORT', 'A private transport is required.', 503);
  if (subscriber && dashboardEnv) throw invalid();
  if (dashboardEnv && (dashboardEnv.STUDIO_META_TEST_RUN !== 'true' ||
      dashboardEnv.STUDIO_META_DASHBOARD_PROOF !== 'confirmed' || dashboardEnv.STUDIO_META_APP_ID !== appId)) throw invalid();
  const version = dashboardEnv ? DASHBOARD_GRAPH_VERSION : GRAPH_VERSION;
  async function request(path, { token, query, body, form, mediaId } = {}) {
    const url = new URL('https://graph.facebook.com/' + version + '/' + path);
    if (query) url.search = new URLSearchParams(query).toString();
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body) headers['Content-Type'] = 'application/json';
    let response, result;
    try {
      response = await transport(url.href, {
        method: body || form ? 'POST' : 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(15000),
        cache: 'no-store', credentials: 'omit',
        ...(body && { body: JSON.stringify(body) }),
        ...(form && { body: form }),
      }, mediaId);
      const chunks = [];
      let total = 0;
      for await (const chunk of response.body) {
        total += chunk.length;
        if (total > 1024 * 1024) throw new Error();
        chunks.push(Buffer.from(chunk));
      }
      result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      // Never surface exceptions carrying exchange codes, PINs, secrets or URLs.
      throw unavailable(!!body);
    }
    if (response.status === 401 || response.status === 403 || result?.error?.code === 190) throw invalidAccess();
    if (response.status === 429) throw error('THROTTLED', 'Meta rate limit reached. Retry later.', 429);
    if (!response.ok || !result || typeof result !== 'object' || result.error) {
      throw unavailable(!!body && (response.status >= 500 || response.status === 408 || response.ok));
    }
    return result;
  }

  async function send(input, token, beforePost) {
    if (!id(input?.phoneNumberId) || !validToken(token)) throw invalid();
    const payload = outbound(input);
    if (dashboardEnv) {
      if (typeof beforePost !== 'function' || input.phoneNumberId !== dashboardEnv.STUDIO_META_TEST_PHONE_NUMBER_ID ||
          payload.to !== dashboardEnv.STUDIO_META_TEST_RECIPIENT) throw invalid();
      // Repeat the entire read-only inspection immediately before the test
      // reply. Recheck the local reply policy after all network reads.
      await verifyTestSender({ portfolioId: dashboardEnv.STUDIO_META_TEST_PORTFOLIO_ID,
        businessAccountId: dashboardEnv.STUDIO_META_TEST_WABA_ID, phoneNumberId: input.phoneNumberId, token },
      () => beforePost());
    }
    const result = await request(input.phoneNumberId + '/messages', { token, body: payload });
    const accepted = result.messages?.[0]?.id;
    const target = result.contacts?.[0]?.input;
    if (result.messaging_product !== 'whatsapp' || !Array.isArray(result.messages) || result.messages.length !== 1 ||
      !clean(accepted, 300) || !/^[A-Za-z0-9._=:+/-]+$/.test(accepted) ||
      (target != null && String(target).replace(/^\+/, '') !== (payload.to || payload.recipient))) throw unavailable(true);
    return { id: accepted };
  }

  // The callback consumes the token in-process. Nothing here subscribes,
  // registers, synchronizes or sends until the caller reserves both assets.
  async function exchange({ mode, code, portfolioId, businessAccountId, phoneNumberId }, acceptGrant) {
    if (dashboardEnv) throw invalid();
    if (subscriber && (mode !== 'coexistence' || !id(portfolioId) || !id(phoneNumberId))) throw invalid();
    if (!id(appId) || !clean(appSecret, 512) || /\s/.test(appSecret) || !clean(code, 2048) || /\s/.test(code) ||
      !id(businessAccountId) || (portfolioId != null && !id(portfolioId)) ||
      ((mode !== 'coexistence' || phoneNumberId != null) && !id(phoneNumberId)) ||
      !['coexistence', 'new'].includes(mode) || typeof acceptGrant !== 'function') throw invalid();
    const started = clock();
    const { access_token: token, token_type: type, expires_in: lifetime } = await request('oauth/access_token', {
      query: { client_id: appId, client_secret: appSecret, code },
    });
    if (!validToken(token) || (type != null && (typeof type !== 'string' || type.toLowerCase() !== 'bearer'))) throw invalidAccess();
    return inspect({ mode, portfolioId, businessAccountId, phoneNumberId, token, lifetime, started }, acceptGrant);
  }

  // Developer dashboard credentials are already issued. This entry point
  // never exchanges a code, subscribes an app or registers a phone.
  async function verifyTestSender({ portfolioId, businessAccountId, phoneNumberId, token }, acceptGrant) {
    if (subscriber) throw invalid();
    if (![appId, portfolioId, businessAccountId, phoneNumberId].every(id) ||
        !clean(appSecret, 512) || /\s/.test(appSecret) || !validToken(token) ||
        typeof acceptGrant !== 'function') throw invalid();
    return inspect({ mode: 'test', portfolioId, businessAccountId, phoneNumberId, token, started: clock() }, acceptGrant);
  }

  // A sandbox phone may still be shared with other apps. Never follow paging
  // links or change subscriptions. An override could route events elsewhere.
  async function assertTestSubscription(businessAccountId, token, owner, displayPhone) {
    if (!id(appId) || !id(businessAccountId) || !validToken(token)) throw invalid();
    const result = await request(businessAccountId + '/subscribed_apps', { token });
    if (!Array.isArray(result.data) || result.data.length !== (dashboardEnv ? 2 : 1) ||
        Object.hasOwn(result, 'paging') || result.data.some(row => !id(row?.whatsapp_business_api_data?.id) ||
          Object.hasOwn(row, 'override_callback_uri') || Object.hasOwn(row.whatsapp_business_api_data, 'override_callback_uri'))) {
      throw mismatch();
    }
    const apps = result.data.map(row => row.whatsapp_business_api_data);
    if (apps.filter(app => app.id === appId).length !== 1) throw mismatch();
    if (dashboardEnv) {
      const other = apps.find(app => app.id !== appId);
      const digits = displayPhone?.replace(/\D/g, '');
      if (!id(owner) || !/^1555\d{7}$/.test(digits) || !clean(other?.name, 256)) throw mismatch();
      const observed = [appId, owner, businessAccountId, digits, other.id, other.name].join('|');
      if (createHash('sha256').update(observed).digest('hex') !== DASHBOARD_DIGEST) throw mismatch();
    }
  }

  async function inspect({ mode, portfolioId, businessAccountId, phoneNumberId, token, lifetime, started }, acceptGrant) {
    const test = mode === 'test';
    const { data: grant } = await request('debug_token', {
      query: { input_token: token }, token: appId + '|' + appSecret,
    });
    if (grant?.app_id !== appId || grant.is_valid !== true || !Array.isArray(grant.scopes) ||
      !REQUIRED.every(scope => grant.scopes.includes(scope))) throw invalidAccess();
    if (grant.granular_scopes != null && (!Array.isArray(grant.granular_scopes) ||
      grant.granular_scopes.some(entry => REQUIRED.includes(entry?.scope) && entry.target_ids !== undefined &&
        (!Array.isArray(entry.target_ids) || !entry.target_ids.includes(businessAccountId))))) throw invalidAccess();
    const expiresAt = grantExpiry(grant, lifetime, started, clock());
    if (test || subscriber) {
      // A subscriber authorizes exactly the selected account for both scopes.
      // A general grant, ambiguous target list or another studio's WABA fails.
      if ((test && !grant.expires_at) || !Array.isArray(grant.granular_scopes)) throw invalidAccess();
      for (const scope of REQUIRED) {
        const targets = grant.granular_scopes.filter(entry => entry?.scope === scope);
        if (targets.length !== 1 || !Array.isArray(targets[0].target_ids) ||
            targets[0].target_ids.length !== 1 || targets[0].target_ids[0] !== businessAccountId) throw invalidAccess();
      }
    }
    const fields = 'id,owner_business_info,account_review_status' + (test || subscriber ? ',name' : '');
    const account = await request(businessAccountId, { token, query: { fields } });
    const owner = account.owner_business_info?.id;
    if (account.id !== businessAccountId || !id(owner) || (portfolioId != null && owner !== portfolioId)) throw mismatch();
    if (account.account_review_status !== 'APPROVED') throw error('RESTRICTED', 'Resolve the account review in WhatsApp Manager first.', 409);
    const testAccount = ['Test Messaging Account', 'Test WhatsApp Business Account'].includes(account.name);
    if ((test && !testAccount) || (subscriber && testAccount)) throw mismatch();
    if (dashboardEnv && (!test || account.name !== 'Test Messaging Account')) throw mismatch();
    const listNumbers = accountMode => request(businessAccountId + '/phone_numbers', { token,
      query: { fields: subscriber || (dashboardEnv && !accountMode) ? 'id,account_mode' : 'id', limit: 100, ...(accountMode && {
        filtering: JSON.stringify([{ field: 'account_mode', operator: 'EQUAL', value: accountMode }]),
      }) } });
    let numbers = await listNumbers(test ? 'SANDBOX' : subscriber ? 'LIVE' : null);
    if (dashboardEnv) {
      if (!Array.isArray(numbers.data) || numbers.data.length || numbers.paging?.next || numbers.paging?.previous) throw mismatch();
      numbers = await listNumbers('LIVE');
      if (numbers.paging?.previous) throw mismatch();
    }
    const expectedMode = dashboardEnv ? 'LIVE' : 'SANDBOX';
    if (!Array.isArray(numbers.data) || (test && (numbers.data.length !== 1 || numbers.paging?.next ||
        (numbers.data[0]?.account_mode !== undefined && numbers.data[0].account_mode !== expectedMode)))) throw mismatch();
    // A coexistence FINISH event can contain just the WABA. Never guess a
    // sender on a multi-number or paginated account, or follow paging URLs.
    if (phoneNumberId == null && numbers.data.length === 1 && !numbers.paging?.next) phoneNumberId = numbers.data[0]?.id;
    if (!id(phoneNumberId) || numbers.data.filter(row => row?.id === phoneNumberId).length !== 1) throw mismatch();
    if (subscriber && !numbers.data.some(row => row?.id === phoneNumberId && row.account_mode === 'LIVE')) throw mismatch();
    // A cosmetic account name cannot prove isolation. Require opposite
    // results for both filters, including a rejection if Meta ignored them.
    if (dashboardEnv) {
      const all = await listNumbers(null);
      if (!Array.isArray(all.data) || all.data.length !== 1 || all.data[0]?.id !== phoneNumberId ||
          all.data[0].account_mode !== 'LIVE' || all.paging?.next || all.paging?.previous) throw mismatch();
    } else if (test) {
      const live = await listNumbers('LIVE');
      if (!Array.isArray(live.data) || live.data.length || live.paging?.next) throw mismatch();
    }
    // LIVE distinguishes a subscriber from a sandbox, but a LIVE phone can still be pending or offline.
    const phoneFields = 'id,display_phone_number,is_on_biz_app,platform_type' + (subscriber ? ',status' : '');
    const phone = await request(phoneNumberId, { token, query: { fields: phoneFields } });
    if (phone.id !== phoneNumberId || !clean(phone.display_phone_number, 40) ||
      !/^\+?[\d ().-]+$/.test(phone.display_phone_number)) throw mismatch();
    if ((test && phone.account_mode !== undefined && phone.account_mode !== expectedMode) ||
        (subscriber && phone.status !== 'CONNECTED') ||
        (subscriber && phone.account_mode !== undefined && phone.account_mode !== 'LIVE') ||
        phone.is_on_biz_app !== (mode === 'coexistence') ||
        phone.platform_type !== (mode === 'new' ? 'NOT_APPLICABLE' : 'CLOUD_API')) {
      throw error('INELIGIBLE', 'This number is ineligible for the selected setup. Keep its current registration.', 409);
    }
    if (test) await assertTestSubscription(businessAccountId, token, owner, phone.display_phone_number);
    if (expiresAt != null && expiresAt <= clock()) throw invalidAccess();
    return acceptGrant({ portfolioId: owner, businessAccountId, phoneNumberId, displayPhone: phone.display_phone_number },
      token, expiresAt, started);
  }

  async function activate({ businessAccountId, phoneNumberId, mode, history, registrationPin, started }, token, beforeEffect) {
    if (dashboardEnv) throw invalid();
    if (subscriber && (mode !== 'coexistence' || history !== false || registrationPin !== undefined ||
        typeof beforeEffect !== 'function')) throw invalid();
    if (!id(businessAccountId) || !id(phoneNumberId) || !validToken(token) || !Number.isSafeInteger(started) ||
      !['coexistence', 'new'].includes(mode) || typeof history !== 'boolean' ||
      (mode === 'new' && (history || !validPin(registrationPin)))) throw invalid();
    async function post(path, body) {
      if (beforeEffect) await beforeEffect();
      if (history && clock() - started >= 86400000) throw error('SYNC_EXPIRED', 'The history import window has closed.', 409);
      return request(path, { token, body });
    }
    const subscribed = await post(businessAccountId + '/subscribed_apps', {});
    if (subscribed.success !== true) throw unavailable(true);
    if (mode === 'new') {
      const registered = await post(phoneNumberId + '/register', { messaging_product: 'whatsapp', pin: registrationPin });
      if (registered.success !== true) throw unavailable(true);
    }
    const requests = {};
    if (history) {
      for (const sync_type of ['smb_app_state_sync', 'history']) {
        const answer = await post(phoneNumberId + '/smb_app_data', { messaging_product: 'whatsapp', sync_type });
        if (!clean(answer.request_id, 256)) throw unavailable(true);
        requests[sync_type] = answer.request_id;
      }
    }
    return requests;
  }

  async function onboard(input) {
    if (typeof input.assertAvailable !== 'function' || typeof input.history !== 'boolean' ||
        (input.mode === 'new' && (input.history || !validPin(input.registrationPin)))) throw invalid();
    return exchange(input, async (assets, token, expiresAt, started) => {
      await input.assertAvailable(assets.phoneNumberId);
      if (expiresAt != null && expiresAt <= clock()) throw invalidAccess();
      const requests = await activate({ ...input, ...assets, started }, token);
      return { ...assets, requests };
    });
  }
  // This path only accepts a pinned, provider-approved test sample. It never
  // adds headers, footers or marketing categories to the studio catalog.
  async function checkSample(binding, token) {
    const sample = require('./metaTestPair');
    sample.checkSample(await request(binding.businessAccountId + '/message_templates', { token, query: sample.query }));
  }
  async function sendPairItem(binding, token, input, check, pair) {
    pair.checkInput(input);
    const inspectAgain = () => verifyTestSender({ portfolioId: binding.portfolioId,
      businessAccountId: binding.businessAccountId, phoneNumberId: binding.phoneNumberId, token }, check);
    const deliver = async message => {
      if (!dashboardEnv) await inspectAgain();
      return send(message, token, check);
    };
    await check();
    if (input.type === 'template') {
      await checkSample(binding, token);
      await check();
      return deliver({ ...input, phoneNumberId: binding.phoneNumberId });
    }
    await inspectAgain();
    const assets = graphAssets({ request, transport, send: message => {
      pair.uploaded(message.mediaId);
      return deliver(message);
    } });
    // This private runner accepts only the exact generated card. Check the
    // snapshot again after async sender verification and before upload.
    return assets.dispatch(binding, token, input, check, bytes => {
      pair.checkInput({ ...input, file: { ...input.file, bytes } });
      return 'clean';
    });
  }
  return { send, onboard, exchange, activate, verifyTestSender, assertTestSubscription, checkSample, sendPairItem,
    assets: dashboardEnv ? undefined : graphAssets({ request, transport, send }) };
}

// IDs are stable across reconnects. Server-side synthetic assets are the only
// supported signup source until the separate, authorized Meta pilot.
function simulatedAssets(studioId) {
  const suffix = BigInt('0x' + createHash('sha256').update('test-studio:' + studioId)
    .digest('hex').slice(0, 15)).toString().padStart(19, '0');
  return {
    portfolioId: '71' + suffix, businessAccountId: '72' + suffix,
    phoneNumberId: '73' + suffix, displayPhone: '+1 202 555 01' + suffix.slice(-2),
  };
}

function createSimulatedProvider() {
  const appId = '81000001';
  const appSecret = randomBytes(32).toString('hex');
  const token = randomBytes(24).toString('hex');
  function simulator(assets, mode, scenario) {
    return async (url, init) => {
      const path = new URL(url).pathname.slice(GRAPH_VERSION.length + 2);
      const last = path.split('/').at(-1);
      const json = (value, status = 200) => Response.json(value, { status });
      if (last === 'access_token') return json({ access_token: token });
      if (last === 'debug_token') return json({ data: { app_id: appId, is_valid: scenario !== 'revoked', scopes: REQUIRED } });
      if (init.headers.Authorization !== 'Bearer ' + token) return json({ error: {} }, 401);
      if (last === 'messages') {
        const payload = JSON.parse(init.body);
        return json({ messaging_product: 'whatsapp', contacts: [{ input: payload.recipient || payload.to }],
          messages: [{ id: 'wamid.sim.' + randomBytes(16).toString('hex') }] });
      }
      if (last === assets.businessAccountId) return json({ id: last, owner_business_info: { id: assets.portfolioId },
        account_review_status: scenario === 'restricted' ? 'REJECTED' : 'APPROVED' });
      if (last === 'phone_numbers') return json({ data: [{ id: assets.phoneNumberId }] });
      if (last === assets.phoneNumberId) {
        const coexists = mode === 'coexistence';
        return json({ id: last, display_phone_number: assets.displayPhone,
          is_on_biz_app: scenario === 'ineligible' ? !coexists : coexists, platform_type: coexists ? 'CLOUD_API' : 'NOT_APPLICABLE' });
      }
      if (last === 'subscribed_apps' || last === 'register') return json({ success: true });
      if (last === 'smb_app_data') return json({ request_id: randomBytes(16).toString('hex') });
      return json({ error: {} }, 400);
    };
  }
  const adapter = createGraphAdapter({ transport: simulator({}) });
  return {
    async send(input) { return adapter.send(input, token); },
    async onboard({ studioId, mode, scenario, history, assertAvailable, clock }) {
      const assets = simulatedAssets(studioId);
      const graph = createGraphAdapter({ appId, appSecret, clock, transport: simulator(assets, mode, scenario) });
      const result = await graph.onboard({ ...assets, mode, history, assertAvailable,
        code: randomBytes(18).toString('hex'), registrationPin: String(randomInt(100000, 1000000)) });
      if (scenario === 'billing') throw error('BILLING', 'Add a payment method in Meta before sending.', 409);
      return result;
    },
  };
}

module.exports = { createGraphAdapter, createSimulatedProvider, simulatedAssets, GRAPH_VERSION, DASHBOARD_GRAPH_VERSION, SIGNUP_VERSION };
