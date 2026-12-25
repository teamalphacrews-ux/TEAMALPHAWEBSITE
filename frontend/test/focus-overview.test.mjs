import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as session from '../src/admin/focus/focusSession.js';

const require = createRequire(import.meta.url);
function component(path, imports) {
  const source = readFileSync(new URL('../src/admin/' + path + '.jsx', import.meta.url), 'utf8');
  const { code } = transformSync(source, {
    loader: 'jsx', jsx: 'automatic', format: 'cjs', define: { 'import.meta.env': '{}' },
  });
  const module = { exports: {} };
  runInNewContext(code, { module, require: key => imports[key] || (key.startsWith('.') ? {} : require(key)) });
  return module.exports;
}

const auth = { useAuth: () => ({ user: { firstName: 'Alex' } }) };
const tiles = component('focus/FocusTiles', { './focusSession': session });
const desk = component('components/overview/CommercialWorkdesk', {
  'react-router-dom': { useNavigate: () => () => {} },
  '../../../context/AuthContext': auth,
  '../../../saas/planAccess.js': { hasFeature: () => false },
  '../../../saas/RestartPreviewLink': () => null,
  '../operations/WorkspaceActionMenu': { WorkspaceActionMenu: () => null },
  '../common/WorkspaceMotionTitle': 'h1',
  '../../focus/FocusTiles': tiles,
});

function checkLauncher(html) {
  assert.equal((html.match(/<button[^>]*aria-label="Focus mode"/g) || []).length, 1);
  assert.match(html, /sx-desk-heading.*sx-focus-launch/);
}

for (const todayMode of [true, false]) {
  test('Focus is available on ' + (todayMode ? 'Today' : 'Insights'), () => {
    const html = renderToStaticMarkup(createElement(desk.WorkdeskHeader, {
      todayMode, date: () => 'Friday', greeting: 'Good morning', name: 'Alex',
    }));
    checkLauncher(html);
    assert.ok(html.includes(todayMode ? 'Good morning, Alex' : 'Studio insights'));
    assert.ok(html.includes('>Today</button>') && html.includes('>Insights</button>'));
  });
}

test('Assigned-only Overview has a personal timer without exposing other workspace modules', () => {
  const { default: Dashboard } = component('pages/Dashboard', {
    '../../context/AuthContext': auth,
    '../../saas/release': { IS_COMMERCIAL_DEPLOYMENT: true },
    '../../saas/useLoginWelcome': { useLoginWelcome: () => null },
    '../../utils/moduleAccess': { hasFullModuleAccess: () => false, canAccessStudioPath: () => false },
    '../../utils/overviewNextActions': { assignedOverviewAction: () => null },
    '../components/common/workspaceNavigation': { workspacePrimaryItems: [], workspaceNavigationGroups: [] },
    '../components/overview/CommercialWorkdesk': desk,
  });
  const html = renderToStaticMarkup(createElement(Dashboard));
  checkLauncher(html);
  assert.match(html, /Welcome, Alex/);
  assert.match(html, /No modules have been assigned/);
  assert.doesNotMatch(html, /href=|New task|Studio insights/);
});
