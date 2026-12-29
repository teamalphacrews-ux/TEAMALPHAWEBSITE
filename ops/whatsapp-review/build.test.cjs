'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { compile, checkBranch, checkBundle } = require('./build.cjs');

test('Render must select the dedicated branch, including when called from the CLI', () => {
  checkBranch(undefined);
  checkBranch('feature/studioxos-whatsapp-cloud-api');
  for (const name of ['', 'main', 'feature/studioxos-whatsapp-cloud-api-old'])
    assert.throws(() => checkBranch(name), /feature branch/);
  const child = spawnSync(process.execPath, [require.resolve('./build.cjs')], {
    env: { RENDER_GIT_BRANCH: 'main' }, encoding: 'utf8',
  });
  assert.equal(child.status, 1);
  assert.match(child.stderr, /feature branch/);
});

test('review guard rejects network calls, storage, live routes, and lazy assets', () => {
  for (const code of [
    'fetch("/inbox")', 'new XMLHttpRequest()', 'navigator.sendBeacon()', 'new WebSocket()',
    'sessionStorage.getItem("draft")', 'localStorage.token', 'document.cookie', 'indexedDB.open()',
    'navigator.serviceWorker.register()', '/api/studio-connect', 'https://example.invalid',
    'src="//example.invalid"', 'import("./other.js")', 'url(/asset.png)', '@import "x.css"',
    '//# sourceMappingURL=app.map',
  ]) assert.throws(() => checkBundle(code), /Reviewer bundle/, code);
});

test('only the static app and icon ship, with restrictive CSP and no inline code', () => {
  const assets = compile();
  assert.deepEqual(Object.keys(assets).sort(), ['icon.png', 'index.html', 'review.css', 'review.js']);
  assert.equal(assets['icon.png'].subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const html = assets['index.html'];
  for (const rule of ["default-src 'none'", "connect-src 'none'", "form-action 'none'", "base-uri 'none'",
    "script-src 'self'", "style-src 'self'", "img-src 'self'", "worker-src 'none'", 'noindex', 'no-referrer'])
    assert.ok(html.includes(rule), rule);
  assert.match(html, /<div id="root"><\/div>/);
  assert.doesNotMatch(html, /unsafe-|<style|<script(?! src=)|\bon\w+=/);
  assert.deepEqual([...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1]),
    ['/icon.png', '/review.css', '/review.js']);
  for (const name of ['review.js', 'review.css']) {
    assert.ok(assets[name].length > 0);
    checkBundle(Buffer.from(assets[name]).toString());
  }
});
