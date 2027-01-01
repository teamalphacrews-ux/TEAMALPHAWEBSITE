import test from 'node:test';
import assert from 'node:assert/strict';
import { projectProfitability, projectTotals, unlinkedBookings } from '../src/admin/components/finance/projectMargins.js';

import { canExportProfitability, exportProfitability, profitabilityCsv } from '../src/admin/components/finance/profitabilityExport.js';
import { notifyNativeWorkspaceChanged } from '../src/native/nativeCapabilities.js';

const wedding = {
  bookingId: 'b1', invoiceId: 'i1', projectId: 'p1', draft: false, total: 15000000,
  invoicePaid: 4500000, bookingPaid: 4500000, ledgerPaid: 4500000,
  margin: { projectId: 'p1', paid: 2000001, pending: 499999, count: 3, tax: 1000000, net: 11500000 },
};
const report = (matches, entries = []) => projectProfitability({ matches, entries, projects: [], leads: [] });

test('project contribution, confirmed receipts and cash are distinct down to one paisa', () => {
  const expense = { type: 'expense', status: 'Paid', studioProjectId: 'p1', category: 'Crew' };
  const { rows } = report([wedding], [
    { ...expense, amount: 5000.01 },
    { ...expense, status: 'Pending', amount: 4999.99, crewFee: { ratePaise: 1000000, paidPaise: 500001 } },
    { ...expense, category: 'Travel', amount: 15000 },
    { ...expense, studioProjectId: null, category: 'Overhead', amount: 1000 },
    { ...expense, type: 'income', status: 'Received', amount: 45000 },
  ]);
  assert.deepEqual(projectTotals(rows), {
    billed: 15000000, balance: 10500000, tax: 1000000, received: 4500000, beforeTax: 14000000, paid: 2000001, pending: 499999,
    contribution: 11500000, cash: 2499999,
  });
  assert.deepEqual(rows[0].costs, [
    { name: 'Crew', paid: 500001, pending: 499999 }, { name: 'Travel', paid: 1500000, pending: 0 },
  ]);
  const [unposted] = report([{ ...wedding, ledgerPaid: 0 }]).rows;
  assert.equal(unposted.received, 0);
  assert.equal(unposted.review, true);
  assert.equal(unposted.cash, -2000001);
});

test('missing costs suppress the combined margin, and losses sort first', () => {
  const noCosts = { ...wedding, bookingId: 'b2', invoiceId: 'i2', projectId: 'p2',
    margin: { projectId: 'p2', paid: 0, pending: 0, count: 0, tax: 0, net: wedding.total } };
  const loss = { ...wedding, bookingId: 'b3', invoiceId: 'i3', projectId: 'p3',
    margin: { projectId: 'p3', paid: 15000000, pending: 1, count: 2, tax: 0, net: -1 } };
  const { rows } = report([noCosts, wedding, loss]);
  assert.deepEqual(rows.map(row => row.contribution), [-1, 11500000, null]);
  assert.equal(projectTotals(rows).contribution, null);
  assert.equal(projectTotals(rows.slice(0, 2)).contribution, 11499999);
});

test('drafts, conflicting links, incomplete data and repeated source IDs cannot inflate project totals', () => {
  for (const override of [{ draft: true }, { issue: 'Review links' }, { ledgerPaid: 5000000 },
    { margin: undefined }, { margin: { ...wedding.margin, tax: 0 } }, { total: 15000000.1 }]) {
    assert.deepEqual(report([{ ...wedding, ...override }]), { rows: [], excluded: 1 });
  }
  for (const key of ['invoiceId', 'bookingId', 'projectId']) {
    const second = { ...wedding, bookingId: 'b2', invoiceId: 'i2', projectId: 'p2', [key]: wedding[key] };
    second.margin = { ...wedding.margin, projectId: second.projectId };
    assert.deepEqual(report([wedding, second]), { rows: [], excluded: 2 });
  }
});

test('confirmed bookings omitted by the matching service are counted once and missing expenses stay unknown', () => {
  const leads = ['b1', 'b2', 'b3'].map(_id => ({ _id, status: 'Converted' }));
  assert.equal(unlinkedBookings([...leads, { _id: 'b4', status: 'New' }], [wedding, { bookingId: 'b2', issue: 'Review' }]), 1);
  const expense = { type: 'expense', status: 'Paid', studioProjectId: 'p1', category: 'Crew' };
  const { rows } = report([wedding], [{ ...expense, amount: 20000.01 },
    { ...expense, status: 'Pending', amount: 4999.99 }]);
  assert.deepEqual(rows[0].costs, []);
  assert.match(profitabilityCsv(rows), /Breakdown unavailable/);
  const { rows: empty } = report([{ ...wedding,
    margin: { ...wedding.margin, count: 0, pending: 0, paid: 0, net: 14000000 } }]);
  assert.match(profitabilityCsv(empty), /,,,,,45000\.00,Missing,No/);
});

test('CSV includes every supplied project and keeps names, numbers and free-text categories out by default', () => {
  const { rows } = report([{ ...wedding, name: 'Customer', number: 'PRIVATE-1' }]);
  const records = Array.from({ length: 14 }, () => rows[0]);
  const output = profitabilityCsv(records);
  assert.equal(output.trim().split('\r\n').length, 15);
  assert.doesNotMatch(output, /Customer|PRIVATE|p1|i1|b1/);
  assert.match(output, /\r\n14,150000\.00,10000\.00,140000\.00,45000\.00,45000\.00,105000\.00/);
  assert.doesNotMatch(profitabilityCsv(rows, true), /Customer/);
  for (const formula of ['=A2', '\t@cmd', '   +1', '－88', '\uFEFF\n=evil', '-456']) {
    const data = profitabilityCsv([{ ...rows[0], projectName: formula, match: { ...wedding, number: 'Q",\n12' } }], true);
    assert.equal(data.trim().split('\n').length, 2);
    assert.match(data, /\r\n1,"'[^"]+","Q"", 12",150000\.00/);
  }
});

test('native CSV export requires fresh owner access and cannot cross a workspace or session change', async t => {
  const user = { id: 'owner', accountId: 'account', studioOwner: true, role: 'admin', workspaceRole: 'owner',
    workspace: { id: 'studio', role: 'owner', planId: 'scale', state: 'active', subscriptionStatus: 'active' } };
  const files = [];
  const token = 'local-test';
  globalThis.localStorage = { getItem: () => token };
  globalThis.window = { StudioOSNative: { available: true, saveFile: async (...args) => files.push(args) } };
  t.after(() => { delete globalThis.window; delete globalThis.localStorage; });
  const { rows } = report([wedding]);
  const perform = verifyOwner => exportProfitability({ rows, user, token, verifyOwner });
  for (const patch of [{ workspaceRole: 'admin' }, { studioOwner: false }, { isPreview: true },
    { workspace: { ...user.workspace, planId: 'free' } }, { workspace: { ...user.workspace, subscriptionStatus: 'expired' } },
    { frozen: true }]) assert.equal(canExportProfitability({ ...user, ...patch }), false);
  for (const patch of [{ workspaceRole: 'admin' }, { workspace: { ...user.workspace, id: 'changed' } },
    { accountId: 'other' }, { id: 'other' }, { workspaceDataVersion: 1 }])
    await assert.rejects(perform(() => ({ ...user, ...patch })), /owner account/);
  await assert.rejects(perform(() => { notifyNativeWorkspaceChanged(); return user; }), /studio session changed/);
  assert.equal(files.length, 0);
  await perform(() => user);
  assert.equal(files.length, 1);
  assert.equal(files[0][1], 'studio-project-profitability.csv');
  assert.equal(await files[0][0].text(), profitabilityCsv(rows).slice(1));
});
