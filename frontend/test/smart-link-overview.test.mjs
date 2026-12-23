import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'esbuild';
import { clientDashboardSummary } from '../src/utils/clientDashboardData.js';
import * as clientProjectData from '../src/utils/clientProjectData.js';
import useHydrated from '../src/saas/useHydrated.js';

const require = createRequire(import.meta.url);
const imports = {
  './useHydrated': { default: useHydrated, __esModule: true },
  '../utils/clientProjectData': clientProjectData,
  '../utils/apiConfig': { API_BASE_URL: '' },
  '../utils/settingsDefaults': { resolveStudioImage: image => image },
};
function load(file) {
  const source = readFileSync(new URL('../src/' + file + '.jsx', import.meta.url), 'utf8');
  const { code } = transformSync(source, { loader: 'jsx', jsx: 'automatic', format: 'cjs' });
  const module = { exports: {} };
  runInNewContext(code, {
    module, exports: module.exports,
    require: name => name.endsWith('.css') ? {} : imports[name] || require(name),
  });
  return module.exports;
}
imports['./SmartLinkMotion'] = load('pages/SmartLinkMotion');
imports['../saas/VisionAppearance'] = load('saas/VisionAppearance');
const { SmartLinkHeader, SmartLinkOverview } = load('pages/SmartLinkOverview');
const accepted = { status: 'Accepted', clientName: 'Sample project', totalPaise: 98000, currency: 'INR' };
const invoice = {
  state: 'issued', document: {
    documentStatus: 'Sent', status: 'Pending', total: 1000, advancePaid: 200,
    currency: 'INR', paymentScheduleEnabled: true,
    paymentSchedule: [
      { dueDate: '2030-07-10', amountPaise: 40000 },
      { dueDate: '2030-04-10', amountPaise: 60000 },
    ],
  },
};
const production = {
  state: 'in_progress', deliveries: [
    { stage: 'Editing' }, { stage: 'Delivered', url: 'https://example.invalid/album' },
  ],
};
function overview(project, quote = accepted) {
  const summary = clientDashboardSummary({ project, quote, now: new Date('2030-01-01') });
  return renderToStaticMarkup(createElement(SmartLinkOverview, {
    quote, summary, paymentAction: 'Make payment', money: value => 'INR ' + value,
  }));
}

test('the header identifies the studio and exactly one selected appearance', () => {
  for (const appearance of ['vision', 'light', 'dark']) {
    const markup = renderToStaticMarkup(createElement(SmartLinkHeader, {
      studio: { name: 'Sample studio' }, appearance, onChange: () => {},
    }));
    assert.match(markup, /Sample studio/);
    assert.equal(markup.match(/aria-pressed="true"/g)?.length, 1);
    assert.match(markup, new RegExp('data-mode="' + appearance + '"[^>]+aria-pressed="true"'));
  }
});

test('a proposal opens the quote for review without accepting, including when explicitly expired', () => {
  const quote = { ...accepted, status: 'Sent' };
  const open = overview(null, quote);
  assert.match(open, /Review quotation/);
  assert.match(open, /INR 980/);
  assert.doesNotMatch(open, /Make payment|Project timeline|Accepted/);
  const expired = overview(null, { ...quote, status: 'Expired' });
  assert.match(expired, /Quotation expired/);
  assert.doesNotMatch(expired, /Review quotation|Make payment/);
});

test('remaining instalment and paid percentage come from the issued invoice', () => {
  const markup = overview({ invoice, production });
  assert.match(markup, /INR 400/);
  assert.match(markup, /20%/);
  assert.match(markup, /Make payment/);
  assert.doesNotMatch(markup, /INR 800|INR 980/);
  const paid = overview({ invoice: { ...invoice, document: { ...invoice.document, status: 'Paid' } }, production });
  assert.match(paid, /View delivery/);
  assert.doesNotMatch(paid, /Make payment/);
});

test('a stale invoice or production payload cannot populate hidden overview sections', () => {
  const visibility = { showPayments: false, showProgress: false, showDeliverables: false };
  const markup = overview({ invoice, production, visibility });
  assert.doesNotMatch(markup, /Make payment|INR|Schedule|Invoice|Project timeline|delivery|In production|50%/i);
  const files = overview({ invoice, production, visibility: { ...visibility, showDeliverables: true } });
  assert.match(files, /View delivery/);
  assert.doesNotMatch(files, /Make payment|Invoice|Production|Editing|50%/);
});

test('the Smart Link uses a controllable canvas without a cover photo on proposals and accepted projects', () => {
  for (const status of ['Sent', 'Accepted']) {
    const markup = overview(null, { ...accepted, status, design: { coverImage: '/old-cover.webp' } });
    assert.match(markup, /<canvas class="sl-light" aria-hidden="true"/);
    assert.match(markup, /aria-label="Play animation"/);
    assert.doesNotMatch(markup, /old-cover|background-image/);
  }
});
