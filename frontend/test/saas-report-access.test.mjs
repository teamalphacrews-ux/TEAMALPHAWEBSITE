import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as plans from '../src/saas/planAccess.js';
import * as access from '../src/utils/moduleAccess.js';
import * as actions from '../src/utils/workspaceActions.js';
import * as time from '../src/utils/studioTime.js';
import * as calculations from '../src/admin/components/operations/insightData.js';
import * as due from '../src/admin/components/finance/duePayments.js';
import * as profitabilityExport from '../src/admin/components/finance/profitabilityExport.js';
import * as projectMargins from '../src/admin/components/finance/projectMargins.js';

const require = createRequire(import.meta.url);
const childrenOnly = ({ children }) => children;
const fixtures = {
  planAccess: plans, moduleAccess: access, workspaceActions: actions, studioTime: time,
  insightData: calculations, duePayments: due, release: { IS_COMMERCIAL_DEPLOYMENT: true },
  PlanLock: { PlanLock: ({ feature }) => 'lock-' + feature, PlanBadge: ({ feature }) => 'badge-' + feature },
  studioIdentity: { useStudioIdentity: () => ({}) },
  WorkspaceModuleSearch: { useWorkspaceModuleSearch: () => true },
  WorkspaceUI: { WorkspaceError: () => null, WorkspaceEmpty: () => null },
  workspaceData: {
    rupees: value => '₹' + value,
    useWorkspaceData: ([path]) => ({ data: [path === '/api/studio/finance' ? {
      entries: [{ amount: 80, type: 'expense', status: 'Paid', category: 'Travel' }],
    } : []] }),
  },
  'react-router-dom': { Link: ({ to, children }) => createElement('a', { href: to }, children), useSearchParams: () => [new URLSearchParams()] },
};

// Render the actual pages using local fixtures, without a browser, API or provider keys.
function render(file, planId, overrides = {}, props = {}, request = {}) {
  const user = { role: 'admin', workspaceRole: 'owner', workspace: { id: 'studio', role: 'owner', planId }, ...overrides };
  const deps = { ...fixtures, AuthContext: { useAuth: () => ({ user, token: 'local' }) } };
  if (request.view) {
    deps.projectMargins = projectMargins;
    deps.profitabilityExport = profitabilityExport;
    deps['react-router-dom'] = { ...fixtures['react-router-dom'],
      useSearchParams: () => [new URLSearchParams({ view: request.view, search: request.search || '' })] };
    deps.workspaceData = { ...fixtures.workspaceData, useWorkspaceData: ([path]) => ({
      data: [path === '/api/studio/finance' ? request.finance : request.projects || []],
    }) };
  }
  function compile(path) {
    const source = readFileSync(new URL('../src/admin/' + path + '.jsx', import.meta.url), 'utf8');
    const { code } = transformSync(source, { loader: 'jsx', jsx: 'automatic', format: 'cjs' });
    const module = {};
    runInNewContext(code, {
      module, URL, URLSearchParams, window: { location: { origin: 'https://example.test' }, matchMedia: () => ({ matches: true }) },
      require: name => {
        if (['react', 'react/jsx-runtime', 'lucide-react'].includes(name)) return require(name);
        const key = name.split('/').at(-1);
        if (key === 'ProjectProfitability.jsx') return compile('components/finance/ProjectProfitability');
        if (['ExpenseBreakdown', 'FinanceAnalysis', 'AccountCashFlow', 'FinanceAccountSummary'].includes(key))
          return compile('components/finance/' + key);
        return deps[key] ?? childrenOnly;
      },
    });
    return module.exports.default;
  }
  return renderToStaticMarkup(createElement(compile(file), { workspace: user.workspace, ...props }));
}

for (const plan of ['starter', 'studio', 'scale']) {
  test(plan + ' keeps ledger and transactions available and enforces report access', () => {
    const page = render('pages/Finance', plan);
    assert.match(page, /Record transaction/);
    assert.match(page, /Paid expenses<\/dt><dd>₹80/);
    for (const title of ['Ledger cash flow', 'Expenses by category', 'Business insights &amp; trends', 'Profitability'])
      assert.equal(page.includes(title), plan === 'scale', title);
    for (const feature of ['financeReports', 'monthlyAnalytics'])
      assert.equal(page.includes('lock-' + feature), plan !== 'scale', feature);
  });

  test(plan + ' retains connection settings while gating AI drafting', () => {
    const page = render('components/integrations/AssistantConnections', plan);
    assert.equal(page.includes('Generate draft'), plan === 'scale');
    assert.equal(page.includes('lock-aiDrafting'), plan !== 'scale');
    const settings = render('components/settings/SettingsConnections', plan);
    assert.match(settings, /href="\/admin\/integrations#assistants"/);
    assert.match(settings, /href="\/admin\/calendar"/);
    assert.equal(settings.includes('badge-aiDrafting'), plan !== 'scale');
    assert.equal(settings.includes('badge-googleCalendar'), plan === 'starter');
  });

  test(plan + ' keeps notification links usable with a separate history action', () => {
    const notifications = Array.from({ length: 20 }, (_, index) => ({
      _id: String(index), title: 'Notice ' + index,
      link: index === 0 ? '/admin/invoices/ref?view=details' : 'https://example.org',
    }));
    const feed = render('components/common/NotificationFeed', plan, {}, { notifications });
    assert.match(feed, /href="\/admin\/invoices\/ref\?view=details"/);
    assert.match(feed, /Mark all read/);
    assert.doesNotMatch(feed, /example\.org/);
    assert.equal(feed.includes('Notice 19'), plan !== 'scale');
    assert.equal(feed.includes('badge-activityHistory'), plan !== 'scale');
    assert.equal(feed.includes('href="/admin/activity-log"'), plan === 'scale');
  });
}

test('Pro does not grant a user access to a restricted finance module', () => {
  assert.equal(render('pages/Finance', 'scale', { moduleAccess: ['calendar'] }), '');
});

test('Profitability opens via Finance and respects plan, module, search and write access', () => {
  const finance = {
    matches: [{ projectId: 'project', invoiceId: 'invoice', bookingId: 'booking', name: 'Client',
      number: 'INV-5', draft: false, total: 15000000, bookingPaid: 4500000, invoicePaid: 4500000,
      ledgerPaid: 1200000, margin: { projectId: 'project', count: 1, tax: 1000000, paid: 4000000, pending: 0, net: 10000000 } }],
    entries: [{ type: 'expense', studioProjectId: 'project', status: 'Paid', category: 'Crew', amount: 40000 }],
  };
  const request = { view: 'profitability', finance, projects: [{ _id: 'project', name: 'Fictional Wedding' }] };
  const page = (user, plan = 'scale', extra = {}) =>
    render('pages/Finance', plan, user, {}, { ...request, ...extra });
  const credentials = { id: 'owner', studioOwner: true };
  const owner = page(credentials);
  assert.match(owner, /Export CSV \(1\)/);
  assert.doesNotMatch(page({}), /Export CSV/);
  assert.doesNotMatch(page(credentials, 'scale', { search: 'unknown' }), /Export CSV/);
  for (const patch of [{ workspaceRole: 'staff' }, { workspaceRole: 'admin' }, { frozen: true }, { isPreview: true }])
    assert.doesNotMatch(page({ ...credentials, ...patch }), /Export CSV/);
  for (const value of ['Project profitability', 'Fictional Wedding', '₹150000', '₹12000', '₹100000',
    '71.4% margin', '₹-28000', 'Add cost', '/admin/invoices/invoice', 'Check payments']) assert.ok(owner.includes(value), value);
  assert.doesNotMatch(page({ workspaceRole: 'staff' }), /Add cost|Record transaction/);
  assert.doesNotMatch(page({}, 'scale', { search: 'unknown' }), /Fictional Wedding/);
  for (const plan of ['starter', 'studio']) assert.doesNotMatch(page({}, plan), /Profitability|Project profitability/);
  const modules = ['finance', 'projects', 'invoices', 'enquiries'];
  for (const module of modules)
    assert.doesNotMatch(page({ moduleAccess: modules.filter(key => key !== module) }), /Profitability|Project profitability/);
});

test('weekly planning is available to the current Pro owner without provider credentials', () => {
  const renderPlanner = (overrides = {}, planId = 'scale') =>
    render('components/integrations/AssistantConnections', planId, { studioOwner: true, ...overrides });
  assert.match(renderPlanner(), /Build weekly plan/);
  for (const overrides of [{ studioOwner: false }, { workspaceRole: 'staff' }, { workspaceRole: 'admin' },
    { isPreview: true }, { frozen: true }]) assert.doesNotMatch(renderPlanner(overrides), /Build weekly plan/);
  for (const plan of ['free', 'starter', 'studio']) assert.doesNotMatch(renderPlanner({}, plan), /Build weekly plan/);
});
