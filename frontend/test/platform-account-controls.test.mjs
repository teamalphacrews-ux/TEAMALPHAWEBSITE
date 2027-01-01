import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as plans from '../src/saas/signupIntent.js';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../src/platform/AccountControls.jsx', import.meta.url), 'utf8');
const { code } = transformSync(source, { loader: 'jsx', jsx: 'automatic', format: 'cjs' });
const module = { exports: {} };
runInNewContext(code, {
  module, exports: module.exports,
  require: name => name === '../saas/signupIntent' ? plans : require(name),
});
const { AccountAccess, ConfirmChange, ChangeHistory } = module.exports;
const render = (component, props) => renderToStaticMarkup(createElement(component, props));
const studio = { name: 'North Studio', planId: 'studio', seatsReserved: 1 };

test('account controls reflect the server state and never offer an ineligible action', () => {
  const access = (state, reason) => render(AccountAccess, { account: { state, revision: 'r1', reason } });
  assert.match(access('active'), /Freeze.*Suspend/);
  assert.match(access('frozen'), /Frozen.*Read-only.*Restore.*Suspend/);
  assert.match(access('suspended'), /Suspended.*Sign-in blocked.*Restore/);
  assert.doesNotMatch(access('suspended'), />Freeze|>Suspend</);
  assert.doesNotMatch(access('disabled'), /<button/);
  assert.doesNotMatch(access('active', 'Protected account'), /<button/);
  assert.doesNotMatch(render(AccountAccess, { account: { state: 'active' } }), /<button/);
});

test('confirmation describes session effects and distinguishes a freeze from a suspension', () => {
  const confirm = state => render(ConfirmChange, { account: { state: 'active' }, change: { state } });
  assert.match(confirm('frozen'), /can sign back in.*cannot make changes.*current sessions.*Confirm freeze/);
  assert.match(confirm('suspended'), /cannot sign in.*current sessions.*Confirm suspension/);
});

test('plan confirmations require a new tier, name the studio and disclose the billing impact', () => {
  const confirm = (planId, busy) => render(ConfirmChange, { change: { studio, planId }, busy });
  assert.match(confirm(), /disabled="">Confirm plan/);
  assert.doesNotMatch(confirm(), /value="studio"/);
  assert.match(confirm('starter'), /North Studio.*from Studio X Plus to .*Studio X Starter.*Confirm downgrade/);
  assert.match(confirm('scale'), /Studio X Pro.*all studio members.*Razorpay charges.*stay the same.*Confirm upgrade/);
  assert.match(confirm('scale', true), /disabled="">Saving/);
  const assigned = { ...studio, billedPlanId: 'scale', subscriptionStatus: 'active' };
  const paid = render(ConfirmChange, { change: { studio: assigned, planId: 'starter' } });
  assert.match(paid, /Billing stays on Studio X Pro/);
  const ended = render(ConfirmChange, { change: { studio: { ...assigned, subscriptionStatus: 'cancelled' } } });
  assert.doesNotMatch(ended, /Billing stays on/);
  const tooMany = render(ConfirmChange, { change: { studio: { ...studio, seatsReserved: 2 } } });
  assert.match(tooMany, /<input[^>]*disabled=""[^>]*value="starter"/);
  assert.doesNotMatch(tooMany, /<input[^>]*disabled=""[^>]*value="scale"/);
});

test('change history uses named tiers and readable access states', () => {
  const history = (from, to, plans) => render(ChangeHistory, {
    changes: [{ at: '2026-01-10', from, to }], formatDate: date => date, plans,
  });
  assert.match(history('starter', 'scale', true), /2026-01-10 · Studio X Starter → Studio X Pro/);
  assert.match(history('frozen', 'active', false), /2026-01-10 · Frozen → Active/);
});

test('an expanded Pro studio can use all ten Plus seats without offering Free as an admin downgrade', () => {
  const example = { ...studio, planId: 'scale', seatsReserved: 10, planEdition: 'growth' };
  const dialog = (planId, seatsReserved) => render(ConfirmChange, { change: { studio: { ...example, seatsReserved }, planId } });
  assert.match(dialog('studio', 10), /10 users · 10 devices/);
  assert.match(dialog('studio', 10), /Confirm downgrade/);
  assert.match(dialog('studio', 11), /disabled="">Confirm plan/);
  assert.doesNotMatch(dialog('studio', 10), /value="free"/);
  assert.match(dialog('free', 1), /disabled="">Confirm plan/);
});
