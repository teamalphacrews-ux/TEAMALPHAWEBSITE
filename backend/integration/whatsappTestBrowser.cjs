'use strict';

// Branch-only CI. Chrome renders the commercial inbox. Only the synthetic
// origin and the ephemeral StudioXOS management routes are accessible.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const { isolatedRegistry } = require('../tests/metaReplicaFixture');

async function openInbox(t, { session, dispatch, allowAssets = false }) {
  const { chromium } = require('playwright-core');
  const frontend = path.resolve(__dirname, '../../frontend');
  const esbuild = createRequire(path.join(frontend, 'package.json'))('esbuild');
  const bundle = await esbuild.build({
    absWorkingDir: frontend, write: false, bundle: true, jsx: 'automatic', platform: 'browser',
    outdir: 'dist', define: { 'import.meta.env': '{}' },
    stdin: { resolveDir: frontend, loader: 'jsx', contents: [
      'import {createRoot} from "react-dom/client";',
      'import "./src/admin/pages/whatsappInbox.css";',
      'import MetaCommercial from "./src/admin/components/integrations/MetaCommercial";',
      'const token = localStorage.getItem("token");',
      'const user = ' + JSON.stringify(session.user) + ';',
      'createRoot(document.querySelector("main")).render(<MetaCommercial role="owner" base={location.origin} user={user} token={token}/>);',
    ].join('\n') },
  });
  const source = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const styles = bundle.outputFiles.find(file => file.path.endsWith('.css')).text;
  const browser = await chromium.launch({ executablePath: process.env.STUDIO_CONTRACT_CHROMIUM });
  t.after(() => browser.close());
  const origin = 'https://studio.invalid';
  const page = await browser.newPage({
    serviceWorkers: 'block', acceptDownloads: allowAssets,
    viewport: allowAssets ? { width: 390, height: 844 } : { width: 1280, height: 900 },
  });
  const errors = [];
  page.on('pageerror', e => errors.push(e.name));
  page.setDefaultTimeout(10000);
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin || url.username || url.password || url.search) return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<style>*{box-sizing:border-box}body{margin:0;font-family:sans-serif}</style>' +
        '<link rel="stylesheet" href="/app.css"><main class="studio-whatsapp-page"></main><script src="/app.js"></script>' });
    if (url.pathname === '/app.js') return route.fulfill({ contentType: 'application/javascript', body: source });
    if (url.pathname === '/app.css') return route.fulfill({ contentType: 'text/css', body: styles });
    const prefix = '/api/studio-connect';
    if (!url.pathname.startsWith(prefix + '/')) return route.abort();
    const endpoint = url.pathname.slice(prefix.length);
    const read = req.method() === 'GET' && (['/inbox', '/connection'].includes(endpoint) ||
      (allowAssets && (endpoint === '/templates' || /^\/threads\/[0-9a-f]{64}\/media\/[0-9a-f]{64}$/.test(endpoint))));
    const write = req.method() === 'POST' && /^\/threads\/[0-9a-f]{64}\/(read|send)$/.test(endpoint);
    if (!read && !write) return route.abort();
    const authorization = req.headers().authorization;
    if (authorization !== 'Bearer ' + session.jwt) return route.abort();
    const { status, body } = await dispatch(endpoint, { method: req.method(), body: req.postData() ?? undefined,
      headers: { authorization, 'content-type': 'application/json' } });
    if (body.includes(session.jwt) || /fake-token-never-disclose|synthetic-once|lookaside\.fbsbx\.com/.test(body)) {
      errors.push('Credential exposure');
      return route.abort();
    }
    return route.fulfill({ status, contentType: 'application/json', body });
  });
  await page.addInitScript(token => localStorage.setItem('token', token), session.jwt);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const visible = label => page.getByText(label, { exact: true }).waitFor({ state: 'visible' });
  await page.goto(origin);
  return { page, click, visible, errors };
}

test('Chrome + disposable MongoDB: receive, mark read, reply, deliver, reload, opt out', { timeout: 90000 }, async t => {
  const db = await isolatedRegistry(t);
  const { harness } = require('../tests/metaRoundTripFixture');
  const { reply } = require('../tests/metaRoundTrip');
  const h = await harness(t, db);
  const { session } = h;
  const { page, click, visible, errors } = await openInbox(t, { session,
    async dispatch(endpoint, init) {
      const response = await h.request('/api/studio-connect' + endpoint, init);
      const body = await response.text();
      assert.ok(!body.includes(h.config.token) && !body.includes(h.config.appSecret), 'Credential exposure');
      return { status: response.status, body };
    },
  });
  await visible('No conversations yet');
  const incoming = h.inbound(session.prompt);
  await h.post({ messages: [incoming, incoming] });
  await click('Refresh');
  await visible('1 unread');
  await page.getByRole('button').filter({ hasText: session.prompt }).click();
  await visible('Received');
  await click('Mark as read');
  await page.getByRole('button', { name: 'Mark as read' }).waitFor({ state: 'hidden' });
  await page.getByLabel(/Reply to /).fill(reply);
  await click('Send reply');
  await visible('Accepted by WhatsApp');
  assert.equal(h.sent.length, 1);
  await h.post({ statuses: [h.status('wamid.out', 'delivered')] });
  await click('Refresh messages');
  await visible('Delivered');
  await page.reload();
  await page.getByRole('button').filter({ hasText: 'WhatsApp client' }).click();
  await visible('Delivered');
  await visible('Received');
  assert.equal(await page.getByRole('article').count(), 2);
  await h.post({ messages: [h.inbound('STOP', h.config.recipient, 'wamid.stop')] });
  await click('Refresh messages');
  await visible('Client opted out');
  assert.equal(await page.getByRole('button', { name: 'Send reply' }).count(), 0);
  assert.equal(h.sent.length, 1);
  assert.deepEqual(errors, []);
});

test('Chrome + disposable MongoDB: download, attach, preview and deliver an approved utility template', {
  timeout: 90000,
}, async t => {
  const db = await isolatedRegistry(t);
  const { createHarness, a, b } = require('../tests/metaWorkflowHarness');
  const { assetFixture } = require('../tests/metaAssetFixture');
  const h = await createHarness({ ...db, t });
  const f = assetFixture(h);
  await h.connect();
  await f.incoming();
  const user = { id: h.actorId(0), workspace: { id: a._id, role: 'owner' } };
  const calls = [];
  const { page, click, visible, errors } = await openInbox(t, {
    allowAssets: true, session: { user, jwt: 'synthetic-browser-owner' },
    async dispatch(endpoint, { body }) {
      // Only the fixture can create the synthetic owner's signed session.
      // The browser never receives the provider credential or the real JWT.
      calls.push(endpoint);
      const result = await h.call(endpoint, body === undefined ? undefined : JSON.parse(body));
      return { status: result.status, body: JSON.stringify(result.body) };
    },
  });
  const button = name => page.getByRole('button', { name, exact: true });
  const article = text => page.getByRole('article').filter({ hasText: text });
  const status = (text, label) => article(text).getByText(label, { exact: true }).waitFor({ state: 'visible' });
  const checkLayout = async () => {
    const composer = page.getByRole('region', { name: 'Compose a WhatsApp reply' });
    await composer.waitFor({ state: 'visible' });
    assert.ok(await composer.evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
      el.getBoundingClientRect().right <= document.documentElement.clientWidth + 1),
    'Composer must fit the visible conversation without horizontal scrolling');
  };

  // Small phone viewport. Download through the authenticated route and
  // verify the saved bytes instead of trusting the filename or a success toast.
  await page.getByRole('button').filter({ hasText: 'Preview image' }).click();
  await checkLayout();
  const [download] = await Promise.all([page.waitForEvent('download'), click('Download attachment')]);
  assert.match(download.suggestedFilename(), /^whatsapp-[a-f0-9]{12}\.png$/);
  assert.deepEqual(await require('node:fs/promises').readFile(await download.path()), f.png);
  await download.delete();
  assert.equal(calls.filter(path => path.includes('/media/')).length, 1);

  const [picker] = await Promise.all([page.waitForEvent('filechooser'), click('Attach file')]);
  await picker.setFiles({ name: 'preview.png', mimeType: 'image/png', buffer: f.png });
  await visible('preview.png');
  await page.getByLabel('Caption (optional)').fill('Gallery sample');
  await checkLayout();
  h.changes.now += 2000;
  await click('Send file');
  await status('Gallery sample', 'Accepted by WhatsApp');
  assert.equal(f.uploads.length, 1);
  assert.equal(f.sent.length, 1);
  assert.equal(f.uploads[0].name, 'preview.png');
  assert.equal(f.uploads[0].type, 'image/png');
  assert.deepEqual(Buffer.from(await f.uploads[0].arrayBuffer()), f.png);
  assert.equal(f.sent[0].type, 'image');
  assert.equal(f.sent[0].image.caption, 'Gallery sample');
  await f.receipt('delivered');
  await click('Refresh messages');
  await status('Gallery sample', 'Delivered');

  // Tablet layout. A parameter change must clear even a just-checked opt-in.
  await page.setViewportSize({ width: 820, height: 1180 });
  await click('Template');
  await page.getByLabel('Approved template').selectOption({ label: 'gallery_ready · en_US' });
  const parameter = page.getByLabel('Parameter 1', { exact: true });
  const consent = page.getByRole('checkbox', { name: 'The client opted in to this update.' });
  await parameter.fill('Preview');
  assert.equal(await button('Send template').isDisabled(), true);
  await page.getByLabel('Opt-in source').selectOption('booking_form');
  await page.getByLabel('Update type').selectOption('gallery');
  await page.getByLabel('Opt-in date and time').fill('2025-01-01T10:00');
  await consent.check();
  await parameter.fill('Summer');
  await visible('Your gallery Summer is ready.');
  assert.equal(await consent.isChecked(), false);
  assert.equal(await button('Send template').isDisabled(), true);
  await consent.check();
  await checkLayout();
  h.changes.now += 2000;
  await click('Send template');
  await status('Your gallery Summer is ready.', 'Accepted by WhatsApp');
  assert.equal(f.sent.length, 2);
  assert.equal(f.sent[1].template.name, 'gallery_ready');
  assert.equal(f.sent[1].template.language.code, 'en_US');
  assert.equal(f.sent[1].template.components[0].parameters[0].text, 'Summer');
  await f.receipt('delivered');
  await click('Refresh messages');
  await status('Your gallery Summer is ready.', 'Delivered');

  await page.reload();
  await page.getByRole('button').filter({ hasText: 'Your gallery Summer is ready.' }).click();
  await status('Gallery sample', 'Delivered');
  await status('Your gallery Summer is ready.', 'Delivered');
  assert.equal(await page.getByRole('article').count(), 3);
  assert.equal(calls.filter(path => path.endsWith('/send')).length, 2);
  assert.equal(calls.filter(path => path === '/templates').length, 1);
  assert.equal(f.uploads.length, 1);
  assert.equal(f.sent.length, 2);
  await db.registry.check();
  const { Message } = require('../models/MetaInbox').metaInboxModels(db.mongoose);
  const collection = Message.collection.name;
  const messages = studio => db.mongoose.connection.getClient().db(studio.databaseName).collection(collection);
  assert.equal(await messages(a).countDocuments({ direction: 'out', status: 'delivered' }), 2);
  assert.equal(await messages(a).countDocuments({ kind: 'template', templateName: 'gallery_ready',
    consentAttestedAt: { $exists: true }, consentSource: 'booking_form', consentPurpose: 'gallery',
    consentObtainedAt: { $gt: 0, $lt: h.changes.now } }), 1);
  assert.doesNotMatch(JSON.stringify(f.sent), /booking_form|consent|obtainedAt/);
  assert.equal(await messages(b).countDocuments(), 0);
  assert.equal(await db.mongoose.connection.db.collection(collection).countDocuments(), 0);
  assert.deepEqual(errors, []);
});
