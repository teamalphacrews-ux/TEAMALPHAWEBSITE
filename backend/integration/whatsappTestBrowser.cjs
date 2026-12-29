'use strict';

// Branch-only CI. Chrome renders the commercial inbox. Only the synthetic
// origin and the ephemeral StudioXOS management routes are accessible.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const { isolatedRegistry } = require('../tests/metaReplicaFixture');

test('Chrome + disposable MongoDB: receive, mark read, reply, deliver, reload, opt out', { timeout: 90000 }, async t => {
  const db = await isolatedRegistry(t);
  const { harness } = require('../tests/metaRoundTripFixture');
  const { reply } = require('../tests/metaRoundTrip');
  const h = await harness(t, db);
  const { session } = h;
  const { chromium } = require('playwright-core');
  const frontend = path.resolve(__dirname, '../../frontend');
  const esbuild = createRequire(path.join(frontend, 'package.json'))('esbuild');
  const bundle = await esbuild.build({
    absWorkingDir: frontend, write: false, bundle: true, jsx: 'automatic', platform: 'browser',
    outdir: 'dist', define: { 'import.meta.env': '{}' },
    stdin: { resolveDir: frontend, loader: 'jsx', contents: [
      'import {createRoot} from "react-dom/client";',
      'import MetaCommercial from "./src/admin/components/integrations/MetaCommercial";',
      'const token = localStorage.getItem("token");',
      'const user = ' + JSON.stringify(session.user) + ';',
      'createRoot(document.querySelector("main")).render(<MetaCommercial role="owner" base={location.origin} user={user} token={token}/>);',
    ].join('\n') },
  });
  const source = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const browser = await chromium.launch({ executablePath: process.env.STUDIO_CONTRACT_CHROMIUM });
  t.after(() => browser.close());
  const origin = 'https://studio.invalid';
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.name));
  page.setDefaultTimeout(10000);
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin || url.search) return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><main></main><script src="/app.js"></script>' });
    if (url.pathname === '/app.js') return route.fulfill({ contentType: 'application/javascript', body: source });
    if (!/^\/api\/studio-connect\/(inbox|connection|threads\/[0-9a-f]{64}\/(read|send))$/.test(url.pathname)) return route.abort();
    const authorization = req.headers().authorization;
    if (authorization !== 'Bearer ' + session.jwt) return route.abort();
    const response = await h.request(url.pathname, { method: req.method(), body: req.postData() ?? undefined,
      headers: { authorization, 'content-type': 'application/json' } });
    const body = await response.text();
    if (body.includes(h.config.token) || body.includes(h.config.appSecret)) {
      errors.push('Credential exposure');
      return route.abort();
    }
    return route.fulfill({ status: response.status, contentType: 'application/json', body });
  });
  await page.addInitScript(token => localStorage.setItem('token', token), session.jwt);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const visible = label => page.getByText(label, { exact: true }).waitFor({ state: 'visible' });
  await page.goto(origin);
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
