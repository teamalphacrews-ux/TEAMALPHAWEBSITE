import test from 'node:test';
import assert from 'node:assert/strict';
import {
  commercialClient, commercialInbox, connectionStatus, disconnectBody, downloadAttachment, fileBody, metaAccess, metaUnavailable,
  metaNotice, prepareAttachment, replyBody, templateBody, templateCatalog, templatePreview,
} from '../src/utils/metaCommercial.js';
import { prepareSignup } from '../src/utils/metaSignupBrowser.js';
import { productPolicies } from '../src/saas/productPolicies.js';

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

test('an explicitly enabled commercial build works only at its HTTPS site with an eligible workspace', () => {
  const origin = 'https://studio.invalid';
  const release = { ...env, DEV: false, PROD: true, VITE_STUDIO_META_ROLLOUT: 'subscribers',
    VITE_SITE_ORIGIN: origin, VITE_API_URL: 'https://api.invalid' };
  const access = (who, changes, site = origin) => metaAccess({ ...user, ...who }, { ...release, ...changes }, 'https:', site);
  assert.equal(access(), 'owner');
  assert.equal(access({ workspaceRole: 'admin' }), 'admin');
  for (const changes of [{ DEV: true }, { PROD: false }, { VITE_STUDIO_META_ROLLOUT: '' }, { VITE_STUDIO_META_CONNECT: 'false' },
    { VITE_API_URL: 'http://api.invalid' }, { VITE_STUDIO_DEPLOYMENT: '' }, { VITE_META_CONNECT_SIMULATION: 'true' }])
    assert.equal(access({}, changes), null);
  assert.equal(access({}, {}, 'https://other.invalid'), null);
  for (const who of [{ isPreview: true }, { frozen: true }, { workspaceRole: 'staff' }, { workspace: null }])
    assert.equal(access(who), null);
  assert.match(metaUnavailable(user), /off on this site/);
  assert.match(metaUnavailable({ ...user, isPreview: true }), /Preview/);
});

test('subscriber UI refuses mismatched studio, pilot and QA app responses before SDK loading', async () => {
  const studioId = 'a'.repeat(24);
  const lease = { subscriberMode: true, studioId, mode: 'coexistence', appId: '1811603889901647', version: 'v5' };
  let response;
  const browser = { localStorage: { getItem: () => 'fake' }, fetch: async () => response };
  const api = commercialClient({ base: 'https://studio.invalid', role: 'owner', token: 'fake', studioId, subscriber: true }, browser);
  for (const bad of [{ studioId: 'b'.repeat(24) }, { subscriberMode: false }, { appId: '1863220915002944' },
    { mode: 'new' }, { version: 'v4' }]) {
    response = Response.json({ ...lease, ...bad });
    await assert.rejects(api('/connection/begin', {}), /does not match/);
  }
  response = new Response('', { status: 404 });
  await assert.rejects(api('/connection'), /unavailable for this studio/);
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
  for (const fields of [{ appId: 'bad' }, { configId: '' }, { mode: 'wrong' }, { version: 'v6' }, { state: '' },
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

test('disconnect requires the owner and the exact connection revision reviewed in the dialog', async () => {
  const connection = { state: 'active', canDisconnect: true, disconnectRevision: 'a'.repeat(64) };
  const reviewed = connection.disconnectRevision;
  const replacement = { ...connection, disconnectRevision: 'b'.repeat(64) };
  assert.equal(disconnectBody(replacement, true, reviewed), null);
  assert.equal(disconnectBody(connection, false, reviewed), null);
  assert.equal(disconnectBody(connection, true, undefined), null);
  assert.equal(disconnectBody({ ...connection, canDisconnect: false }, true, reviewed), null);
  assert.equal(disconnectBody({ ...connection, state: 'pending' }, true, reviewed), null);
  const sent = [];
  const api = commercialClient({ base: 'https://studio.invalid', token: 'session', role: 'owner' }, {
    localStorage: { getItem: () => 'session' },
    async fetch(url, init) {
      sent.push({ url, method: init.method, body: JSON.parse(init.body) });
      return Response.json({ enabled: true, connected: false, state: 'disconnected' });
    },
  });
  await api('/connection/disconnect', disconnectBody(connection, true, reviewed));
  assert.deepEqual(sent, [{ url: 'https://studio.invalid/api/studio-connect/connection/disconnect',
    method: 'POST', body: { revision: reviewed } }]);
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

test('subscriber inbox verifies read access and binds every cursor page to the same active sender grant', async () => {
  const connectionRevision = 'a'.repeat(64);
  const connection = { subscriberMode: true, studioId: user.workspace.id, connected: true, canReadInbox: true, connectionRevision };
  const data = { simulation: false, actor: { id: user.id, owner: true }, studio: user.workspace, threads: [], connectionRevision };
  const load = (api, changes) => commercialInbox(api, user, 2, undefined, { ...connection, ...changes });
  let calls = 0;
  for (const changes of [{ connected: false }, { canReadInbox: false }, { studioId: 'another-studio' },
    { connectionRevision: undefined }, { connectionRevision: [connectionRevision] }, { connectionRevision: 'invalid' }])
    await assert.rejects(load(async () => { calls++; return data; }, changes), /Refresh status/);
  assert.equal(calls, 0);
  const pages = revision => async path => path === '/inbox'
    ? { ...data, nextCursor: '123_' + 'c'.repeat(64) } : { ...data, connectionRevision: revision };
  assert.deepEqual(await load(pages(connectionRevision)), { rows: [], more: false });
  for (const revision of [undefined, 'b'.repeat(64), [connectionRevision]]) {
    await assert.rejects(load(pages(revision)), /connection changed/);
    await assert.rejects(load(async () => ({ ...data, connectionRevision: revision })), /connection changed/);
  }
});

test('text replies require a current, unblocked conversation and open reply window', () => {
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

const thread = { version: 9, blocked: false, identityReview: false, windowUntil: 200 };
const flags = { canSend: true, canTemplates: true, canMedia: true };
const approved = { name: 'booking_update', language: 'en_US', body: 'Hello {{1}}, your appointment is on {{2}}.', parameters: 2 };

test('catalog and attachments use authenticated read-only endpoints, never IDs or links supplied by Meta', async () => {
  const paths = ['/templates', '/threads/' + 'a'.repeat(64) + '/media/' + 'b'.repeat(64)];
  const calls = [];
  let active = 'session';
  const host = {
    localStorage: { getItem: () => active },
    async fetch(url, init) {
      calls.push(url);
      assert.equal(init.headers.Authorization, 'Bearer session');
      assert.equal(init.redirect, 'error');
      assert.equal(init.method, 'GET');
      assert.equal(init.cache, 'no-store');
      assert.equal(init.referrerPolicy, 'no-referrer');
      if (calls.length === 3) active = 'another-session';
      return Response.json({ templates: [] });
    },
  };
  const api = commercialClient({ base: 'https://studio.invalid', role: 'admin', token: active }, host);
  for (const path of paths) {
    await api(path);
    await assert.rejects(api(path, {}));
    await assert.rejects(api(path + '?workspace=other'));
  }
  await assert.rejects(api('/threads/' + 'a'.repeat(64) + '/media/1234567890'));
  await assert.rejects(api('https://studio.invalid/templates'));
  await assert.rejects(api(paths[1]));
  assert.equal(calls.length, 3);
});

test('files are validated before encoding, captioned in an open window and never mixed with templates or text', async () => {
  const tooBig = { size: 5242881, name: 'oversize.png', type: 'image/png', arrayBuffer: assert.fail };
  await assert.rejects(prepareAttachment(tooBig));
  const file = (name, type, content) => new File([content], name, { type });
  for (const item of [
    file('image.png', 'image/png', '<svg/>'), file('../invoice.pdf', 'application/pdf', '%PDF-1'),
    file('.hidden.pdf', 'application/pdf', '%PDF-1'), file('a\u202e.pdf', 'application/pdf', '%PDF-1'),
    file('clip.mp4', 'audio/mpeg', 'ID3'), file('wrong.mp4', 'video/mp4', 'xxxxftypavif'),
    file('photo.jpg', 'image/jpeg', ''), file('x.svg', 'image/svg+xml', '<svg/>'),
  ]) await assert.rejects(prepareAttachment(item));

  for (const sample of [
    file('sound.mp3', 'audio/mpeg', 'ID3 sample'),
    file('image.JPG', 'image/jpeg', Uint8Array.of(255, 216, 255, 224)),
    file('image.png', 'image/png', Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)),
    file('film.mp4', 'video/mp4', 'xxxxftypmp42'),
    file('quote.pdf', 'application/pdf', '%PDF-' + 'x'.repeat(55000)),
  ]) {
    const attachment = await prepareAttachment(sample);
    assert.equal(attachment.data, Buffer.from(await sample.arrayBuffer()).toString('base64'));
    const build = (changes = {}, caption = '', now = 100) => fileBody({ ...thread, ...changes }, flags, 9, attachment, caption, now);
    assert.deepEqual(build(), { version: 9, attachment });
    if (sample.type === 'audio/mpeg') assert.equal(build({}, 'caption'), null);
    else assert.deepEqual(build({}, '  Album '), { version: 9, attachment: { ...attachment, caption: 'Album' } });
    for (const change of [{ identityReview: true }, { blocked: true }, { version: 10 }, { windowUntil: 99 }])
      assert.equal(build(change), null);
    assert.equal(build({}, 'x'.repeat(1025)), null);
    assert.equal(build({}, 'x\ty'), null);
    assert.equal(build({}, '', 200), null);
    for (const f of [{ canMedia: false }, { canSend: false }])
      assert.equal(fileBody(thread, { ...flags, ...f }, 9, attachment, '', 100), null);
    assert.equal(replyBody(thread, { version: 9, text: 'body', attachment }, true, 100), null);
  }
});

test('incoming media is downloaded as a file, never embedded, and its temporary URL is released', async t => {
  let link, clicks = 0, revocations = 0;
  const doc = {
    createElement(tag) {
      assert.equal(tag, 'a');
      link = { click() { clicks++; }, remove() { this.removed = true; } };
      return link;
    },
    body: { appendChild(node) { assert.equal(node, link); } },
  };
  const urls = {
    createObjectURL(blob) { assert.equal(blob.type, 'application/octet-stream'); return 'blob:local'; },
    revokeObjectURL(value) { assert.equal(value, 'blob:local'); revocations++; },
  };
  const file = { filename: 'album.pdf', mime: 'application/pdf', data: btoa('%PDF-1.4'), url: 'https://invalid.test' };
  for (const extra of [{ filename: 'x.html' }, { filename: '../photo.pdf' }, { data: 'data:application/pdf;base64,a' },
    { mime: 'text/html' }, { data: btoa('<html>') }, { data: 'xyz' }])
    assert.throws(() => downloadAttachment({ ...file, ...extra }, doc, urls));
  assert.equal(clicks, 0);
  const timers = [];
  t.mock.method(globalThis, 'setTimeout', fn => timers.push(fn));
  downloadAttachment(file, doc, urls);
  assert.equal(clicks, 1);
  assert.equal(link.download, 'album.pdf');
  assert.equal(link.href, 'blob:local');
  assert.ok(link.removed);
  timers.forEach(fn => fn());
  assert.equal(revocations, 1);
});

test('only unique utility templates with ordered positional fields reach the picker', () => {
  const catalog = (...templates) => templateCatalog({ templates });
  assert.deepEqual(catalog({ ...approved, status: 'APPROVED', category: 'UTILITY' }), [approved]);
  for (const change of [{ body: '{{1}}{{1}}' }, { body: '{{2}}{{1}}' }, { body: '{{name}}' },
    { language: 'en US' }, { status: 'PAUSED' }, { category: 'MARKETING' },
    { body: 'x'.repeat(1025), parameters: 0 }, { body: '{{1}}' }, { parameters: -1 }])
    assert.throws(() => catalog({ ...approved, ...change }));
  assert.throws(() => catalog(approved, approved));
  assert.equal(catalog(approved, { ...approved, language: 'kn' }).length, 2);
  assert.deepEqual(catalog(), []);
});

test('a template requires reviewed opt-in and the exact current thread even outside the reply window', () => {
  const values = [' Team ', 'Monday'];
  const evidence = { source: 'booking_form', purpose: 'appointment', obtainedAt: 1720000000000 };
  const build = (changes, args = values, consent = true) =>
    templateBody({ ...thread, ...changes }, flags, 9, approved, args, consent, evidence);
  assert.equal(templatePreview(approved.body, values), 'Hello Team, your appointment is on Monday.');
  assert.deepEqual(build({ windowUntil: 0 }), { version: 9, template: {
    ...approved, parameters: ['Team', 'Monday'], consent: true, evidence,
  } });
  for (const change of [{ identityReview: true }, { blocked: true }, { blocked: undefined }, { status: 'resolved' },
    { version: 10 }, { windowUntil: NaN }]) assert.equal(build(change), null);
  for (const args of [[''], ['Team'], ['Team', ' \t '], ['a    b', 'Mon'], ['a\nb', 'Mon'], ['a', '{{2}}'],
    ['a', 'x'.repeat(257)], Array(2)]) assert.equal(build({}, args), null);
  assert.equal(build({}, values, false), null);
  for (const f of [{ canTemplates: false }, { canSend: false }])
    assert.equal(templateBody(thread, { ...flags, ...f }, 9, approved, values, true, evidence), null);
  assert.equal(replyBody(thread, { version: 9, text: 'hello', template: approved }, true, 100), null);
});

test('opt-in fields reject future dates, arbitrary notes and references outside the active chat', () => {
  const now = 1800000000000;
  const message = { direction: 'in', origin: 'live', kind: 'text', status: 'received',
    text: 'Yes, send WhatsApp reminders.', id: 'b'.repeat(64), at: now - 2000 };
  const evidence = { source: 'booking_form', purpose: 'appointment', obtainedAt: message.at };
  const build = (info, messages = [message]) =>
    templateBody({ ...thread, messages }, flags, 9, approved, ['Team', 'Tuesday'], true, info, now);
  for (const invalid of [undefined, null, {}, { ...evidence, obtainedAt: now + 1 },
    { ...evidence, obtainedAt: '2025-01-05' }, { ...evidence, obtainedAt: now / 1000 },
    { ...evidence, source: 'toString' }, { ...evidence, purpose: ['delivery'] },
    { ...evidence, source: 'whatsapp' }, { ...evidence, notes: 'name' }, { ...evidence, messageId: message.id }])
    assert.equal(build(invalid), null);
  const linked = { ...evidence, source: 'whatsapp', messageId: message.id };
  assert.deepEqual(build(linked).template.evidence, linked);
  for (const change of [{ direction: 'out' }, { origin: 'history' }, { status: 'read' },
    { kind: 'image' }, { at: message.at - 1 }, { id: 'c'.repeat(64) }, { text: '[text]' }])
    assert.equal(build(linked, [{ ...message, ...change }]), null);
  assert.equal(build(linked, []), null);
  assert.doesNotMatch(JSON.stringify(build(linked)), /WhatsApp reminders/);
});

test('the public WhatsApp notice distinguishes subscriber sync, pilot attachments and local disconnection', () => {
  const sections = productPolicies.privacy.sections;
  const copy = id => sections.find(section => section.id === id).paragraphs.join(' ');
  const inbox = copy('whatsapp'), deletion = copy('whatsapp-deletion');
  assert.match(inbox, /authorised administrators/);
  assert.match(inbox, /replies sent from the phone/);
  assert.match(inbox, /does not import earlier chats/);
  assert.match(inbox, /attachment uploads and downloads are disabled for subscribers/);
  assert.match(inbox, /encrypted connection credentials/);
  assert.match(inbox, /reply STOP/);
  assert.match(deletion, /Stored chats remain/);
  assert.match(deletion, /Meta permissions and phone registration unchanged/);
  assert.match(deletion, /support@studioxos\.com/);
});
