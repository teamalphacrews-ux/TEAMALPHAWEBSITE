import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as links from '../src/saas/productLinks.js';
import * as policies from '../src/saas/productPolicies.js';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../src/saas/ProductHelpPage.jsx', import.meta.url), 'utf8');
const { code } = transformSync(source, { loader: 'jsx', jsx: 'automatic', format: 'cjs', define: { 'import.meta.env.VITE_STUDIO_DEPLOYMENT': JSON.stringify('commercial') } });
const module = { exports: {} };
const imports = { './VisionAppearance': { VisionAppearance: () => null }, './HomeOpening': { HomeBrand: () => null }, './productLinks': links, './productPolicies': policies };
runInNewContext(code, {
  module, exports: module.exports,
  require: name => name.endsWith('.css') ? {} : imports[name] ?? require(name),
});
const render = page => renderToStaticMarkup(createElement(module.exports.default, { page }));

test('Studio X OS help and policies link to public product pages on the same site', () => {
  const titles = { privacy: 'Privacy Policy', terms: 'Terms of Service', support: 'Studio X OS support' };
  for (const [page, title] of Object.entries(titles)) {
    const html = render(page);
    assert.ok(html.includes('<h1>' + title + '</h1>'));
    assert.doesNotMatch(html, /teamalpha\.photography/i);
    for (const target of Object.keys(titles)) {
      assert.equal(links.PRODUCT_HELP_LINKS[target], '/studio-os/' + target);
      assert.ok(html.includes('href="/studio-os/' + target + '"'));
    }
    assert.match(html, /href="mailto:support@studioxos\.com"/);
    assert.match(html, /href="tel:\+919110603953"/);
  }
});

test('the direct WhatsApp pilot explains opt-out, local disconnect and deletion separately', () => {
  const html = render('privacy');
  for (const id of ['whatsapp', 'whatsapp-deletion']) {
    assert.ok(html.includes('href="#' + id + '"'));
    assert.ok(html.includes('id="' + id + '"'));
  }
  assert.match(html, /reply STOP/);
  assert.match(html, /Stored chats remain/);
  assert.match(html, /Disconnection leaves Meta permissions and phone registration unchanged/);
  assert.match(html, /WhatsApp data deletion/);
  assert.ok(html.includes(links.PRODUCT_SUPPORT.email));
  assert.doesNotMatch(html, /STUDIO_META_|developers\.facebook\.com\/apps\/|Bearer /);
});

test('support displays the office location and policy contents have working section targets', () => {
  const contact = render('support');
  assert.match(contact, /Team Alpha Photography/);
  assert.match(contact, /ITI Employees Layout, Annapurneshwari Nagar/);
  assert.match(contact, /Bengaluru, Karnataka 560091/);
  for (const page of ['privacy', 'terms']) {
    const html = render(page);
    const anchors = [...html.matchAll(/href="#([^"]+)"/g)].map(match => match[1]);
    assert.ok(anchors.length > 1);
    for (const id of anchors) assert.ok(html.includes('id="' + id + '"'));
  }
});
