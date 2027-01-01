'use strict';

// Branch-only browser check. Real React, Express auth and disposable MongoDB.
// Context-wide interception includes the popup's very first navigation.
// Neither the Meta SDK nor Graph contacts an external service.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const { isolatedRegistry } = require('../tests/metaReplicaFixture');

const origin = 'https://studio.invalid';
const sdkUrl = 'https://connect.facebook.net/en_US/sdk.js';
const popupUrl = 'https://www.facebook.com/fixture/signup';

async function commercialBundle() {
  const frontend = path.resolve(__dirname, '../../frontend');
  const esbuild = createRequire(path.join(frontend, 'package.json'))('esbuild');
  const bundle = await esbuild.build({
    absWorkingDir: frontend, write: false, bundle: true, jsx: 'automatic', platform: 'browser',
    outdir: 'dist', loader: { '.jpg': 'dataurl', '.svg': 'dataurl', '.png': 'dataurl', '.webp': 'dataurl' },
    define: { 'import.meta.env': JSON.stringify({
      DEV: false, PROD: true, VITE_STUDIO_META_CONNECT: 'true', VITE_STUDIO_DEPLOYMENT: 'commercial',
      VITE_SITE_ORIGIN: origin, VITE_STUDIO_META_ROLLOUT: 'subscribers',
    }) },
    stdin: { resolveDir: frontend, loader: 'jsx', contents: [
      'import {createRoot} from "react-dom/client";',
      'import {MemoryRouter, Routes, Route} from "react-router-dom";',
      'import WhatsAppConnectionCard from "./src/admin/components/integrations/WhatsAppConnectionCard";',
      'import WhatsAppInbox from "./src/admin/pages/WhatsAppInbox";',
      'import {AuthProvider, useAuth} from "./src/context/AuthContext";',
      'import {StudioPreferencesProvider} from "./src/admin/components/common/StudioPreferences";',
      'import {metaAccess} from "./src/utils/metaCommercial";',
      'function Signup() {',
      '  const {user, token, loading, sessionError} = useAuth();',
      '  if (loading || sessionError || !metaAccess(user)) return null;',
      '  return <Routes><Route path="/" element={<WhatsAppConnectionCard/>}/>',
      '    <Route path="/admin/whatsapp" element={<WhatsAppInbox/>}/></Routes>;',
      '}',
      'createRoot(document.querySelector("main")).render(<MemoryRouter><AuthProvider>',
      '  <StudioPreferencesProvider><Signup/></StudioPreferencesProvider>',
      '</AuthProvider></MemoryRouter>);',
    ].join('\n') },
  });
  return bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
}

// The SDK supplies the code separately. The asset event must arrive via
// postMessage from the exact cross-origin WindowProxy opened during login.
function fakeSdk(appId, configId, url) {
  window.FB = {
    init(options) {
      if (options.appId !== appId || options.autoLogAppEvents !== false || options.cookie !== false)
        throw new Error('Unexpected SDK setup');
    },
    login(callback, options) {
      if (options.config_id !== configId || options.response_type !== 'code' ||
          options.override_default_response_type !== true || options.extras.version !== 'v5')
        throw new Error('Unexpected login setup');
      window.open(url, '_blank', 'popup,width=640,height=680');
      callback({ authResponse: { code: 'synthetic-once' } });
    },
  };
  window.fbAsyncInit();
}

function popupHtml(assets, providerPortfolioId) {
  const data = { business_id: assets.portfolioId, phone_number_id: assets.phoneNumberId,
    messaging_account_ids: [assets.businessAccountId], is_on_biz_app: true };
  return `<!doctype html><link rel="icon" href="data:,"><button id="cancel">Cancel signup</button><button id="finish">Finish signup</button>
    <button id="same">Report portfolio conflict</button><button id="owner">Select provider portfolio</button>
    <script>
      const selected = ${JSON.stringify(data)};
      function emit(event, data = selected) {
        window.opener.postMessage(JSON.stringify({type:'WA_EMBEDDED_SIGNUP', event, data}),
          ${JSON.stringify(origin)});
        window.close();
      }
      document.querySelector('#cancel').onclick = () => emit('CANCEL');
      document.querySelector('#same').onclick = () => emit('ERROR', {error_code:3441128, error_message:'private fixture text'});
      document.querySelector('#owner').onclick = () => emit('FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
        {...selected, business_id: ${JSON.stringify(providerPortfolioId)}});
      document.querySelector('#finish').onclick = () => emit('FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING');
    </script>`;
}

test('Chrome + disposable MongoDB: subscriber connects, receives inbound messages and app echoes automatically, then disconnects',
  { timeout: 90000 }, t => exerciseSignup(t, false));

test('Chrome + disposable MongoDB: an expired subscriber can disconnect but cannot read, reconnect or send',
  { timeout: 90000 }, t => exerciseSignup(t, true));

async function exerciseSignup(t, expired) {
  const db = await isolatedRegistry(t);
  const { createHarness, a, b, assets, hex, message, payload } = require('../tests/metaWorkflowHarness');
  const { runInWorkspace } = require('../saas/tenantContext');
  const { Credential } = require('../saas/metaRegistry').registryModels(db.mongoose);
  const h = await createHarness({ ...db, t, subscriber: true });
  assert.equal(h.env.STUDIO_META_TEST_STUDIOS, undefined);

  // Keep the harness JWT on the server. Only this opaque synthetic session
  // maps to actor zero. No route parameter or request body selects a studio.
  const actor = 0, token = hex(24);
  const user = { _id: h.actorId(actor), role: 'admin', studioOwner: true, workspaceRole: 'owner',
    workspace: { id: a._id, name: 'Studio North', setupRequired: false, state: 'active' } };
  const source = await commercialBundle();
  const sdk = '(' + fakeSdk.toString() + ')(...' +
    JSON.stringify([h.env.STUDIO_META_APP_ID, h.env.STUDIO_META_CONFIG_ID, popupUrl]) + ');';
  const { chromium } = require('playwright-core');
  const browser = await chromium.launch({ executablePath: process.env.STUDIO_CONTRACT_CHROMIUM,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block' });
  context.setDefaultTimeout(12000);
  const errors = [], mutations = [], leases = [], removals = [];
  let sdkLoads = 0, inboxReads = 0;
  context.on('page', page => page.on('pageerror', error => errors.push(error.name)));
  await context.routeWebSocket('**/*', socket => socket.close());
  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const auth = req.headers().authorization;
    if (req.method() === 'GET' && !auth) {
      if (url.href === sdkUrl && !req.headers().referer) {
        sdkLoads++;
        return route.fulfill({ contentType: 'application/javascript', headers: { 'access-control-allow-origin': origin }, body: sdk });
      }
      if (url.href === popupUrl) return route.fulfill({ contentType: 'text/html',
        body: popupHtml(assets, h.env.STUDIO_META_PROVIDER_PORTFOLIO_ID) });
      if (url.href === origin + '/') return route.fulfill({ contentType: 'text/html',
        body: '<!doctype html><link rel="icon" href="data:,"><main></main><script src="/app.js"></script>' });
      if (url.href === origin + '/app.js') return route.fulfill({ contentType: 'application/javascript', body: source });
    }
    // Synthetic app shell services. WhatsApp calls below always go to the
    // authenticated Express routes in the isolated replica harness.
    if (url.origin === origin && !url.search && auth === 'Bearer ' + token) {
      if (req.method() === 'GET' && url.pathname === '/api/auth/me') return route.fulfill({ json: user });
      if (req.method() === 'GET' && url.pathname === '/api/studio/preferences') return route.fulfill({ json: { preferences: {} } });
      if (req.method() === 'POST' && url.pathname === '/api/studio/security/activity') return route.fulfill({ json: { ok: true } });
    }
    if (url.href === origin + '/api/studio/settings/enquiry-form' && req.method() === 'GET' &&
        req.headers()['x-auth-token'] === token) {
      return route.fulfill({ json: { form: {}, channels: {}, recent: [] } });
    }
    const api = url.pathname.match(/^\/api\/studio-connect(\/(?:connection|inbox))(\/(?:begin|cancel|finish|disconnect))?$/);
    if (url.origin !== origin || url.search || auth !== 'Bearer ' + token || !api ||
        req.method() !== (api[2] ? 'POST' : 'GET') || (api[2] && api[1] !== '/connection')) {
      errors.push('Unexpected browser request');
      return route.abort();
    }
    if (api[2]) mutations.push(api[2]);
    if (api[1] === '/inbox') inboxReads++;
    if (api[2] === '/disconnect') removals.push(req.postDataJSON());
    const response = await h.call(api[1] + (api[2] || ''), api[2] ? req.postDataJSON() : undefined, actor);
    if (api[2] === '/begin') leases.push(response.body.state);
    return route.fulfill({ status: response.status, contentType: 'application/json', body: JSON.stringify(response.body) });
  });
  const page = await context.newPage();
  await page.addInitScript(({ token, user, origin }) => {
    if (location.origin !== origin || localStorage.getItem('token')) return;
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(user));
  }, { token, user, origin });
  const button = name => page.getByRole('button', { name, exact: true });
  const visible = text => page.getByText(text, { exact: true }).waitFor({ state: 'visible' });
  async function signup(action) {
    await button('Connect with Meta').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('Studio North').waitFor();
    await dialog.getByText(/Meta unlinks all companion devices/).waitFor();
    assert.doesNotMatch(await dialog.innerText(), /test account|New Cloud API number|Request contacts/);
    assert.equal(await button('Prepare signup').isDisabled(), true);
    await page.getByRole('checkbox', { name: 'I understand these changes and can authorise messaging and account management for this studio.',
      exact: true }).check();
    await button('Prepare signup').click();
    const popupOpened = page.waitForEvent('popup');
    await button('Continue with Meta').click();
    const popup = await popupOpened;
    await popup.getByRole('button', { name: action }).click();
  }

  await page.goto(origin);
  async function openInbox() {
    const manage = page.getByRole('link', { name: 'Manage connection' });
    await manage.waitFor();
    assert.equal(await manage.getAttribute('href'), '/admin/whatsapp#connection');
    await page.getByRole('link', { name: 'Open inbox' }).click();
    await visible('Set up automatic messages');
  }
  await openInbox();
  await visible('Disconnected');
  assert.equal(sdkLoads, 0);
  await signup('Cancel signup');
  await visible('Meta signup was cancelled. No connection was saved.');
  await signup('Report portfolio conflict');
  await page.getByText(/Meta blocks this connection/).waitFor();
  assert.doesNotMatch(await page.locator('body').innerText(), /private fixture text|synthetic-once/);
  // Even a valid FINISH event for the app owner's own portfolio must be
  // rejected on the server before exchanging the code or subscribing.
  await signup('Select provider portfolio');
  await page.getByText(/The app owner cannot connect through subscriber signup/).waitFor();
  assert.deepEqual(mutations, ['/begin', '/cancel', '/begin', '/cancel', '/begin', '/finish']);
  assert.deepEqual(h.calls, []);
  assert.equal((await h.call('/connection')).body.state, 'disconnected');
  await signup('Finish signup');
  await visible('Connected · ' + assets.displayPhone);
  await visible('No conversations yet');
  assert.equal(h.calls.filter(call => call === 'access_token').length, 1);
  assert.equal(h.calls.filter(call => call === 'subscribed_apps').length, 1);
  assert.equal(h.calls.includes('register'), false);
  assert.equal(h.calls.includes('smb_app_data'), false);
  assert.equal((await h.call('/connection', undefined, 1)).body.state, 'disconnected');
  assert.equal((await h.call('/inbox', undefined, 1)).status, 409);
  const binding = await db.registry.lookup(assets.businessAccountId, assets.phoneNumberId);
  assert.equal(binding._id, a._id);
  await runInWorkspace(a, async () => {
    const sealed = await db.registry.credential(a._id, binding.generation);
    assert.match(sealed, /^v1\.first\./);
    assert.ok(!sealed.includes('fake-token-never-disclose'));
  });
  await runInWorkspace(b, async () => assert.equal(await Credential.countDocuments(), 0));
  const stored = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, location.href]));
  assert.equal(new Set(leases).size, 4);
  assert.ok(![...leases, 'synthetic-once', 'fake-token-never-disclose'].some(value => stored.includes(value)));
  if (expired) {
    assert.equal((await h.post(payload([message('Test enquiry before expiry')]))).status, 200);
    assert.equal((await h.call('/inbox')).body.threads[0].messages[0].text, 'Test enquiry before expiry');
    h.workspaces[0].subscriptionStatus = 'expired';
    const { body } = await h.call('/connection');
    assert.equal(body.canDisconnect, true);
    for (const key of ['canConnect', 'canManage', 'canReadInbox', 'canMarkRead', 'canSend', 'canMedia', 'canTemplates']) {
      assert.equal(body[key], false, key);
    }
    assert.equal((await h.call('/inbox')).status, 403);
  }
  const beforeReload = inboxReads;
  await page.reload();
  await openInbox();
  await visible('Connected · ' + assets.displayPhone);
  if (expired) {
    await visible('This workspace is read-only. You can still disconnect WhatsApp.');
    await visible('Renew your studio subscription to access WhatsApp conversations.');
    assert.equal(inboxReads, beforeReload);
    assert.equal(await page.getByText('Test enquiry before expiry').count(), 0);
    assert.equal(await page.getByRole('region', { name: 'WhatsApp Business inbox' }).count(), 0);
    assert.equal(await button('Mark as read').count(), 0);
    assert.equal(await page.getByRole('textbox').count(), 0);
    assert.equal(await button('Connect with Meta').count(), 0);
    await button('Disconnect').click();
    await page.getByText(/Stored chats remain in this workspace/).waitFor();
    await button('Cancel').click();
    assert.equal((await h.call('/connection')).body.state, 'active');
  } else {
    await visible('No conversations yet');
    const inbound = message('Can we book a portrait session?', 'wamid.client');
    assert.equal((await h.post(payload([inbound]))).status, 200);
    // Wait for a real polling cycle without clicking refresh or reloading.
    const row = page.locator('.wa-conversation-row').filter({ hasText: inbound.value.messages[0].text.body });
    await row.waitFor({ state: 'visible', timeout: 25000 });
    await row.click();
    await visible('Received');
    await visible('1 unread');
    // New messages sent on the linked phone must reach the open thread
    // without a send from the StudioXOS browser or an extra unread count.
    h.changes.now += 1000;
    const reply = 'Yes, Saturday is available.';
    const echo = { field: 'smb_message_echoes', value: {
      messaging_product: 'whatsapp', metadata: { phone_number_id: assets.phoneNumberId },
      message_echoes: [{ id: 'wamid.mobile', timestamp: String(h.changes.now / 1000), type: 'text',
        from: assets.displayPhone.replace(/\D/g, ''), to: inbound.value.messages[0].from, text: { body: reply } }],
    } };
    assert.equal((await h.post(payload([echo]))).status, 200);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.locator('.wa-message.outbound').getByText(reply, { exact: true }).waitFor();
    await visible('1 unread');
    assert.equal(await page.getByRole('article').count(), 2);
    assert.equal((await h.call('/inbox', undefined, 1)).status, 409);
    assert.equal(h.calls.includes('messages'), false);
  }
  const graphCalls = h.calls.slice();
  const { disconnectRevision: revision } = (await h.call('/connection')).body;
  assert.match(revision, /^[a-f0-9]{64}$/);
  assert.deepEqual(removals, []);
  await button('Disconnect').click();
  await button('Confirm disconnect').click();
  await visible('Disconnected');
  assert.deepEqual(h.calls, graphCalls);
  assert.deepEqual(removals, [{ revision }]);
  if (expired) {
    await page.reload();
    await openInbox();
    await visible('Disconnected');
    assert.equal(await button('Disconnect').count(), 0);
    assert.equal(await button('Connect with Meta').count(), 0);
    assert.equal((await h.call('/connection')).body.canDisconnect, false);
  }
  assert.equal(await db.registry.lookup(assets.businessAccountId, assets.phoneNumberId), null);
  await runInWorkspace(a, async () => assert.equal(await Credential.countDocuments(), 0));
  assert.equal(sdkLoads, 1);
  assert.deepEqual(mutations, ['/begin', '/cancel', '/begin', '/cancel', '/begin', '/finish', '/begin', '/finish', '/disconnect']);
  assert.deepEqual(errors, []);
}
