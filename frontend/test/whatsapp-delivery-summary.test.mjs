import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as schedules from '../src/admin/components/studio/whatsappSchedules.js';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../src/admin/components/studio/WhatsAppDeliverySummary.jsx', import.meta.url), 'utf8');
const { code } = transformSync(source, { loader: 'jsx', jsx: 'automatic', format: 'cjs' });
const module = { exports: {} };
runInNewContext(code, { module, require: key => key === './whatsappSchedules' ? schedules : require(key) });
const render = (delivery, recent = []) => renderToStaticMarkup(createElement(module.exports.default, { delivery, recent }));

test('delivery summary counts only retained Delivered and Read callbacks, separately from recent attempt outcomes', () => {
  const at = '2026-12-30T10:20:30Z';
  const html = render({
    whatsappReply: { state: 'delivered', at },
    whatsappWelcome: { state: 'read', at },
    whatsappInvoice: { state: 'submitted', at },
    whatsappPayment: { state: 'delivered', at: 'not a date' },
    whatsappQuote: { state: 'sent', at },
    whatsappOwnerAlert: { state: 'approved', at },
    unknown: { state: 'read', at },
  }, [
    { kind: 'whatsappWelcome', state: 'failed' },
    { kind: 'whatsappWelcome', state: 'read' },
    { kind: 'whatsappInvoice', state: 'submitted' },
    { kind: 'whatsappEventReminder', state: 'unknown' },
  ]);
  assert.match(html, /Delivery confirmed for 2 of 14 automations/);
  assert.equal(html.split('No delivery receipt on file').length - 1, 12);
  assert.equal(html.split('<time').length - 1, 2);
  assert.match(html, /Booking welcome.*Last receipt · Read.*Latest attempt · Failed/);
  assert.match(html, /Invoice link.*No delivery receipt on file.*Latest attempt · Provider accepted/);
  assert.match(html, /Event reminder.*No delivery receipt on file.*Latest attempt · Check with provider/);
  assert.doesNotMatch(html, /Invalid Date|Latest attempt · Read/);
});

test('missing history is never presented as a measured zero or inferred from sender approval', () => {
  for (const missing of [undefined, null, []]) {
    const html = render(missing);
    assert.match(html, /Delivery history unavailable/);
    assert.doesNotMatch(html, /confirmed for/);
  }
  assert.match(render({}), /Delivery confirmed for 0 of 14 automations/);
});
