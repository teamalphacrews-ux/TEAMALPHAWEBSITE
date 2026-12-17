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
function render(file, planId, overrides = {}, props = {}) {
  const user = { role: 'admin', workspaceRole: 'owner', workspace: { id: 'studio', role: 'owner', planId }, ...overrides };
  const deps = { ...fixtures, AuthContext: { useAuth: () => ({ user, token: 'local' }) } };
  function compile(path) {
    const source = readFileSync(new URL('../src/admin/' + path + '.jsx', import.meta.url), 'utf8');
    const { code } = transformSync(source, { loader: 'jsx', jsx: 'automatic', format: 'cjs' });
    const module = {};
    runInNewContext(code, {
      module, URL, URLSearchParams, window: { location: { origin: 'https://example.test' }, matchMedia: () => ({ matches: true }) },
      require: name => {
        if (['react', 'react/jsx-runtime', 'lucide-react'].includes(name)) return require(name);
        const key = name.split('/').at(-1);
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
    for (const title of ['Ledger cash flow', 'Expenses by category', 'Business insights &amp; trends'])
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
