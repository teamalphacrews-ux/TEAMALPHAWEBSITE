import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as signupIntent from '../src/saas/signupIntent.js';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../src/saas/PlanEmblem.jsx', import.meta.url), 'utf8');
const { code } = transformSync(source, { loader: 'jsx', jsx: 'automatic', format: 'cjs' });
const module = { exports: {} };
runInNewContext(code, {
  module, exports: module.exports,
  require: name => name === './signupIntent' ? signupIntent : name.endsWith('.css') ? {} : require(name),
});
const { PlanEmblem, PlanName } = module.exports;
const render = (Component, props, child) => renderToStaticMarkup(createElement(Component, props, child));

test('each billing plan gets one readable text badge and one complete plan name', () => {
  for (const { id: planId, name } of signupIntent.STUDIO_PLANS) {
    const badge = render(PlanEmblem, { planId });
    assert.ok(badge.includes('data-tier="' + planId + '"'));
    assert.doesNotMatch(badge, /aria-hidden|<svg/);
    assert.equal(badge.replace(/<[^>]+>/g, ''), name.replace('Studio X ', ''));
    assert.equal(render(PlanName, { planId }), 'Studio X ' + badge);
    assert.equal(render(PlanName, { planId, name }), 'Studio X ' + badge);
  }
});

test('unknown plans and custom labels never receive another tier’s badge', () => {
  for (const planId of [undefined, null, 'unknown', 'constructor']) {
    assert.equal(render(PlanEmblem, { planId }), '');
    assert.equal(render(PlanName, { planId }), planId ?? '');
  }
  assert.equal(render(PlanName, { planId: 'scale', name: 'Custom' }), 'Custom');
  assert.equal(render(PlanName, { planId: 'custom', name: 'Studio X Pro' }), 'Studio X Pro');
});

test('locked features keep the decorative lock and expose the required plan as text', () => {
  const lock = createElement('svg', { 'aria-hidden': true });
  const badge = render(PlanEmblem, { planId: 'studio' }, lock);
  assert.match(badge, /<svg aria-hidden="true"><\/svg>Plus<\/span>/);
});
