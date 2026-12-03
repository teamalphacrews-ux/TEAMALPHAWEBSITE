import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import * as react from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import * as moduleAccess from '../src/utils/moduleAccess.js';
import * as workspaceLocale from '../src/utils/workspaceLocale.js';
import * as eventSchedule from '../src/utils/eventSchedule.js';
import * as quotationStatus from '../src/utils/quotationStatus.js';

const source = readFileSync(new URL('../src/admin/components/contacts/ContactRelatedTables.jsx', import.meta.url), 'utf8');
const { code } = transformSync(source, { loader: 'jsx', jsx: 'automatic', format: 'cjs' });
function render(component, props, user = { studioOwner: true }, timezone = 'America/Los_Angeles') {
  const module = { exports: {} };
  const mocks = {
    react, 'react/jsx-runtime': jsxRuntime,
    'react-router-dom': { Link: ({ to, ...rest }) => react.createElement('a', { href: to, ...rest }) },
    '../../../context/AuthContext': { useAuth: () => ({ user }) },
    '../common/StudioPreferences': { useStudioPreferences: () => ({ preferences: { timezone, dateFormat: 'iso', timeFormat: '24h' } }) },
    '../../../utils/studioIdentity': { useStudioIdentity: () => ({ identity: {} }) },
    '../../../utils/moduleAccess': moduleAccess,
    '../../../utils/workspaceLocale': workspaceLocale,
    '../../../utils/eventSchedule': eventSchedule,
    '../../../utils/quotationStatus': quotationStatus,
    '../operations/workspaceData': { rupees: String },
  };
  runInNewContext(code, { module, require: name => mocks[name] });
  return renderToStaticMarkup(react.createElement(module.exports[component], props));
}

test('documents respect module access, show unambiguous titles and use the actual creation timestamp', () => {
  const records = {
    quotations: [{ _id: 'q', documentNumber: 'Q-12' }],
    invoices: [{ _id: 'i', invoiceNumber: 'INV-27', documentStatus: 'Sent', createdAt: '2026-11-29T06:00:00Z', invoiceDate: '2026-11-30' }],
  };
  const html = render('ContactDocuments', records);
  for (const value of ['Quote #Q-12', 'Invoice #INV-27', 'Issued', '2026-11-28']) assert.ok(html.includes(value));
  assert.doesNotMatch(html, /undefined|2026-11-30|Not scheduled/);
  const staff = { moduleAccess: ['contacts'], workspaceRole: 'staff' };
  const limited = render('ContactDocuments', records, staff);
  assert.match(limited, /No documents to show/);
  assert.doesNotMatch(limited, /INV-27|Q-12|[Cc]reate/);
  assert.equal(render('ContactPayments', { invoices: records.invoices }, staff), '');
});

test('message drafts with missing text remain accessible to read-only contacts users', () => {
  const html = render('ContactConversations', { documents: [{ _id: 'm', type: 'Message' }] }, { moduleAccess: ['contacts'], workspaceRole: 'staff' });
  assert.match(html, /aria-haspopup="dialog"/);
  assert.match(html, /Untitled message/);
  assert.match(html, /No message text yet/);
});

test('sessions preserve all-day dates across timezones and format timed sessions in the viewer’s timezone', () => {
  const sessions = [
    { _id: 'all', title: 'Wedding', allDay: true, startDate: '2026-12-02', endDateExclusive: '2026-12-04', start: '2026-12-01T18:30:00Z', end: '2026-12-03T18:30:00Z' },
    { _id: 'timed', title: 'Call', start: '2026-12-02T02:00:00Z' },
    { _id: 'legacy' },
  ];
  for (const [zone, timed] of [['America/Los_Angeles', '2026-12-01 · 18:00'], ['Asia/Kolkata', '2026-12-02 · 07:30']]) {
    const html = render('ContactSessions', { sessions }, undefined, zone);
    assert.ok(html.includes('2026-12-02 – 2026-12-03 · All day'));
    assert.ok(html.includes(timed + ' · ' + zone));
    assert.match(html, /Date not set/);
    assert.doesNotMatch(html, /Invalid Date|Time not set/);
  }
});
