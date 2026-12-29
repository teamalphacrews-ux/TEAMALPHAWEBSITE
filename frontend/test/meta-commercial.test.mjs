import test from 'node:test';
import assert from 'node:assert/strict';
import { commercialClient, commercialInbox, connectionStatus, metaAccess, metaNotice, replyBody } from '../src/utils/metaCommercial.js';
import { prepareSignup } from '../src/utils/metaSignupBrowser.js';

const env = { DEV: true, VITE_STUDIO_META_CONNECT: 'true', VITE_STUDIO_DEPLOYMENT: 'commercial' };
const user = { role: 'admin', workspaceRole: 'owner', id: 'test-owner', workspace: { id: 'studio-A' } };
const lease = () => ({
  appId: '1000000', configId: '1000001', state: 's'.repeat(43), graphVersion: 'v25.0',
  version: 'v4', mode: 'coexistence', expiresAt: Date.now() + 60000,
});

test('commercial access requires an HTTPS commercial build, separate feature flag and approved workspace role', () => {
  const access = (changes, flags) => metaAccess({ ...user, ...changes }, { ...env, ...flags }, 'https:');
  assert.equal(access(), 'owner');
  assert.equal(access({ workspaceRole: 'admin' }), 'admin');
  for (const who of [{ workspaceRole: 'staff' }, { role: 'client' }, { workspace: null }, { isPreview: true }, { frozen: true }, { id: '' }])
    assert.equal(access(who), null);
  for (const flags of [{ DEV: false }, { DEV: undefined }, { VITE_STUDIO_META_CONNECT: undefined }, { VITE_STUDIO_META_CONNECT: true },
    { VITE_META_CONNECT_SIMULATION: 'true' }, { VITE_STUDIO_DEPLOYMENT: undefined }]) assert.equal(access({}, flags), null);
  assert.equal(metaAccess(user, env, 'http:'), null);
});

function fakeBrowser() {
  const listeners = new Set(), scripts = [], popup = { close() { popup.closed = true; } };
  const browser = {
    location: { protocol: 'https:' },
    document: {
      createElement() { return { remove() {} }; },
      head: { appendChild(script) { scripts.push(script); } },
    },
    open() { return popup; },
    addEventListener(name, callback) { if (name === 'message') listeners.add(callback); },
    removeEventListener(name, callback) { if (name === 'message') listeners.delete(callback); },
  };
  const sdk = {
    init(config) { sdk.config = config; },
    login(callback, options) {
      sdk.options = options;
      sdk.callback = callback;
      browser.open();
    },
  };
  function load() {
    browser.FB = sdk;
    browser.fbAsyncInit();
  }
  function message({ event = 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', data = { waba_id: '999000' },
    origin = 'https://www.facebook.com', source = popup } = {}) {
    for (const callback of listeners) callback({ source, origin, data: JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event, data }) });
  }
  return { browser, listeners, scripts, sdk, load, message };
}

test('invalid, expired or unrecognized leases cannot load the SDK', async () => {
  const { browser, scripts } = fakeBrowser();
  for (const fields of [{ appId: 'bad' }, { configId: '' }, { mode: 'wrong' }, { version: 'v5' }, { state: '' },
    { graphVersion: 'bad' }, { expiresAt: 0 }]) await assert.rejects(prepareSignup({ ...lease(), ...fields }, browser));
  browser.location.protocol = 'http:';
  await assert.rejects(prepareSignup(lease(), browser));
  assert.equal(scripts.length, 0);
});

test('SDK only loads on preparation, has no auto logging, and uses a fresh click to open the exact popup', async () => {
  const { browser, scripts, listeners, sdk, message, load } = fakeBrowser();
  assert.equal(scripts.length, 0);
  const options = lease();
  const ready = prepareSignup(options, browser);
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].src, 'https://connect.facebook.net/en_US/sdk.js');
  assert.equal(scripts[0].referrerPolicy, 'no-referrer');
  load();
  const launch = await ready;
  assert.deepEqual(sdk.config, { appId: options.appId, version: options.graphVersion,
    autoLogAppEvents: false, xfbml: false, cookie: false, status: false });
  assert.equal(sdk.options, undefined);
  const original = browser.open, results = [];
  const args = { signal: new AbortController().signal, finish: value => results.push(value), stopped: assert.fail };
  launch(args);
  assert.equal(browser.open, original);
  assert.equal(sdk.options.extras.featureType, 'whatsapp_business_app_onboarding');
  assert.equal(sdk.options.extras.sessionInfoVersion, '3');
  assert.equal(sdk.options.response_type, 'code');
  assert.equal(sdk.options.state, undefined);
  assert.equal(listeners.size, 1);
  message({ origin: 'https://fakefacebook.com' });
  message({ source: {} });
  sdk.callback({ authResponse: { code: 'test-code', accessToken: 'ignored' } });
  await Promise.resolve();
  assert.deepEqual(results, []);
  message();
  message();
  assert.deepEqual(results, [{ state: options.state, code: 'test-code', mode: options.mode, businessAccountId: '999000' }]);
  assert.equal(listeners.size, 0);
  assert.throws(() => launch(args));
  await prepareSignup(lease(), browser);
  assert.equal(scripts.length, 1);
  await assert.rejects(prepareSignup({ ...lease(), appId: '5555555' }, browser));
});

test('the SDK allows the new-number finish message before the code and sends only verified fields', async () => {
  const { browser, sdk, message, load } = fakeBrowser();
  const options = { ...lease(), mode: 'new' };
  const ready = prepareSignup(options, browser);
  load();
  const results = [];
  (await ready)({ signal: new AbortController().signal, finish: value => results.push(value), stopped: assert.fail });
  assert.deepEqual(sdk.options.extras, { setup: {} });
  message({ event: 'FINISH', data: { business_id: '100000', waba_id: '100001', phone_number_id: '100002', extra: 'ignored' } });
  assert.equal(results.length, 0);
  sdk.callback({ authResponse: { code: 'test-code' } });
  await Promise.resolve();
  assert.deepEqual(results, [{ state: options.state, code: 'test-code', mode: 'new',
    portfolioId: '100000', businessAccountId: '100001', phoneNumberId: '100002' }]);
});

test('cancellation, invalid IDs, wrong multi-account response or missing code never exchange and remove listeners', async () => {
  for (const scenario of ['abort', 'missing', 'invalid', 'multiple', 'new-missing', 'CANCEL', 'ERROR']) {
    const { browser, listeners, sdk, message, load } = fakeBrowser();
    const ready = prepareSignup({ ...lease(), mode: scenario === 'new-missing' ? 'new' : 'coexistence' }, browser);
    load();
    const controller = new AbortController(), stops = [];
    (await ready)({ signal: controller.signal, finish: assert.fail, stopped: reason => stops.push(reason) });
    if (scenario === 'abort') {
      const popup = browser.open();
      controller.abort();
      assert.equal(popup.closed, true);
    }
    else if (scenario === 'missing') sdk.callback({});
    else if (scenario === 'invalid') message({ data: { waba_id: '123456', business_id: null } });
    else if (scenario === 'multiple') message({ data: { waba_id: '123456', waba_ids: [] } });
    else if (scenario === 'new-missing') message({ event: 'FINISH' });
    else message({ event: scenario });
    await Promise.resolve();
    assert.equal(listeners.size, 0);
    message();
    sdk.callback({ authResponse: { code: 'ignored' } });
    await Promise.resolve();
    assert.equal(stops.length, scenario === 'abort' ? 0 : 1);
  }
});

test('SDK load errors and blocked, ambiguous or failed popups leave the global opener intact', async () => {
  for (const scenario of ['blocked', 'ambiguous', 'throws', 'no-handle', 'script']) {
    const { browser, sdk, listeners, load, scripts } = fakeBrowser();
    const ready = prepareSignup(lease(), browser);
    if (scenario === 'script') {
      scripts[0].onerror();
      await assert.rejects(ready);
      assert.equal(browser.fbAsyncInit, undefined);
      continue;
    }
    load();
    if (scenario === 'blocked') browser.open = () => null;
    if (scenario === 'ambiguous') sdk.login = () => { browser.open(); browser.open(); };
    if (scenario === 'throws') sdk.login = () => { throw new Error(); };
    if (scenario === 'no-handle') sdk.login = () => {};
    const original = browser.open;
    const launch = await ready;
    assert.throws(() => launch({ signal: new AbortController().signal, finish: assert.fail, stopped: assert.fail }));
    assert.equal(browser.open, original);
    assert.equal(listeners.size, 0);
  }
});

test('commercial requests use the active studio token, allowlisted paths, HTTPS and no redirects or retries', async () => {
  const requests = [], session = { base: 'https://test.invalid', role: 'owner', token: 'fixture' };
  let token = session.token, result = { enabled: true, connected: false, state: 'disconnected' };
  const host = {
    localStorage: { getItem: () => token },
    async fetch(url, init) {
      requests.push({ url, init });
      return { ok: true, json: async () => result };
    },
  };
  const api = commercialClient(session, host);
  assert.equal(connectionStatus(await api('/connection')), result);
  await api('/connection/finish', { code: 'opaque' });
  assert.equal(requests[1].url, session.base + '/api/studio-connect/connection/finish');
  assert.equal(requests[1].init.headers.Authorization, 'Bearer fixture');
  assert.equal(requests[1].init.method, 'POST');
  assert.equal(requests[1].init.body, '{"code":"opaque"}');
  assert.equal(requests[1].init.redirect, 'error');
  assert.equal(requests[1].init.cache, 'no-store');
  assert.equal(requests[1].init.credentials, 'omit');
  await assert.rejects(commercialClient({ ...session, role: 'admin' }, host)('/connection/disconnect', {}));
  await assert.rejects(commercialClient({ ...session, base: 'http://test.invalid' }, host)('/connection'));
  await assert.rejects(api('//other.invalid/api'));
  await assert.rejects(api('/inbox?cursor=../bad'));
  await assert.rejects(api('/connection/finish'));
  await assert.rejects(api('/connection', {}));
  token = 'switched';
  await assert.rejects(api('/connection'));
  assert.equal(requests.length, 2);
  token = session.token;
  result = { simulation: true };
  await assert.rejects(api('/connection'));
  assert.throws(() => connectionStatus({ connected: true, enabled: true, state: 'pending' }));
  assert.throws(() => connectionStatus({ connected: true, state: 'active' }));
});

test('inbox pagination discards simulations, stale actors and cross-studio pages, and deduplicates rows', async () => {
  const row = { id: 'f'.repeat(64), messages: [] };
  const data = { simulation: false, actor: { id: user.id, owner: true }, studio: user.workspace, threads: [row], nextCursor: '123_' + row.id };
  const api = changes => async path => path === '/inbox' ? data : { ...data, nextCursor: null, ...changes };
  assert.deepEqual(await commercialInbox(api({}), user, 2), { rows: [row], more: false });
  for (const change of [{ simulation: true }, { actor: { id: 'someone' } }, { studio: { id: 'other-studio' } },
    { actor: { id: user.id, owner: false } }, { nextCursor: data.nextCursor }, { nextCursor: '../bad' }, { threads: [{ ...row, id: 'bad' }] }])
    await assert.rejects(commercialInbox(api(change), user, 2));
});

test('real replies are text only and require a current, unblocked conversation and open reply window', () => {
  const thread = { version: 5, blocked: false, identityReview: false, windowUntil: 50 };
  const draft = { version: 5, text: ' Hello ', media: {}, note: 'private' };
  assert.deepEqual(replyBody(thread, draft, true, 1), { version: 5, text: 'Hello' });
  for (const change of [{ blocked: true }, { identityReview: true }, { blocked: undefined }, { version: 6 },
    { windowUntil: 1 }, { windowUntil: '1000' }]) assert.equal(replyBody({ ...thread, ...change }, draft, true, 1), null);
  assert.equal(replyBody(thread, draft, false, 1), null);
  assert.equal(replyBody(thread, { ...draft, text: 'x'.repeat(4097) }, true, 1), null);
});

test('server notices are displayed without exposing raw exceptions or account fields', async () => {
  const host = {
    localStorage: { getItem: () => 'fixture' },
    fetch: async () => ({ ok: false, json: async () => ({ message: 'Check the phone.', details: 'hidden' }) }),
  };
  const api = commercialClient({ base: 'https://test.invalid', role: 'owner', token: 'fixture' }, host);
  await assert.rejects(api('/connection'), error => metaNotice(error, 'fallback') === 'Check the phone.');
  assert.equal(metaNotice(new Error('test-code'), 'fallback'), 'fallback');
});
