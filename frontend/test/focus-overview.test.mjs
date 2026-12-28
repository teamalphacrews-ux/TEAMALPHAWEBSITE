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
function component(path, imports, globals = {}) {
  const source = readFileSync(new URL('../src/admin/' + path + '.jsx', import.meta.url), 'utf8');
  const { code } = transformSync(source, {
    loader: 'jsx', jsx: 'automatic', format: 'cjs', define: { 'import.meta.env': '{}' },
  });
  const module = { exports: {} };
  runInNewContext(code, { ...globals, module, require: key => imports[key] || (key.startsWith('.') ? {} : require(key)) });
  return module.exports;
}

const auth = { useAuth: () => ({ user: { firstName: 'Alex' } }) };
const wave = component('focus/FocusWave', { '../components/operations/useReducedStudioMotion': () => true }).default;
const tiles = component('focus/FocusTiles', { './focusSession': session, './FocusWave': wave });
const desk = component('components/overview/CommercialWorkdesk', {
  'react-router-dom': { useNavigate: () => () => {} },
  '../../../context/AuthContext': auth,
  '../../../saas/planAccess.js': { hasFeature: () => false },
  '../../../saas/RestartPreviewLink': () => null,
  '../operations/WorkspaceActionMenu': { WorkspaceActionMenu: () => null },
  '../common/WorkspaceMotionTitle': 'h1',
  '../../focus/FocusTiles': tiles,
});

test('Panoramic Focus paints once while idle or motion-reduced and animates while running', () => {
  for (const [running, reduced] of [[false, false], [true, false], [true, true]]) {
    let effect, frame, paints = 0;
    const ctx = {
      clearRect() { paints++; }, createLinearGradient: () => ({ addColorStop() {} }),
      beginPath() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {},
    };
    const canvas = { width: 360, height: 120, getContext: () => ctx };
    const FocusWave = component('focus/FocusWave', {
      react: { useRef: value => ({ current: value ?? canvas }), useEffect: fn => { effect = fn; } },
      '../components/operations/useReducedStudioMotion': () => reduced,
    }, {
      document: { addEventListener() {}, removeEventListener() {} },
      IntersectionObserver: class { observe() {} disconnect() {} },
      requestAnimationFrame: fn => { frame = fn; return 1; },
      cancelAnimationFrame: () => { frame = undefined; },
    }).default;
    FocusWave({ panoramic: true, running });
    const cleanup = effect();
    assert.equal(paints, 1);
    assert.equal(Boolean(frame), running && !reduced, `running=${running}, reduced=${reduced}`);
    if (frame) {
      const tick = frame;
      frame = undefined;
      tick(1000);
      assert.equal(paints, 2);
      assert.equal(typeof frame, 'function');
    }
    cleanup?.();
    assert.equal(frame, undefined);
  }
});

function checkLauncher(html) {
  assert.equal((html.match(/<button[^>]*aria-label="Focus mode"/g) || []).length, 1);
  assert.match(html, /sx-desk-heading.*fc-backdrop.*<canvas.*sx-focus-launch/);
  assert.equal((html.match(/<canvas/g) || []).length, 1);
  assert.doesNotMatch(html, /fc-elapsed/);
}

test('One shared wave and progress line leave the three Focus controls and live statistics intact', () => {
  const start = new Date(2026, 11, 25, 9).getTime();
  const now = start + 10 * 60000;
  const active = { start, end: start + 60 * 60000, spans: [[start, start + 408000]] };
  const { FocusTiles } = component('focus/FocusTiles', {
    './FocusWave': wave,
    './focusSession': { ...session, useFocusSession: () => ({ now, active, sessions: [active] }) },
  });
  const html = renderToStaticMarkup(createElement(FocusTiles));
  assert.match(html, /fc-backdrop.*<canvas.*fc-elapsed.*sx-focus-row/);
  assert.equal((html.match(/<canvas/g) || []).length, 1);
  assert.equal((html.match(/aria-haspopup="dialog"/g) || []).length, 3);
  assert.match(html, /Focusing.*role="timer">50:00.*Time left/);
  assert.match(html, /Attention Quality.*68%.*Last 60 min/);
  assert.match(html, /Focus Stability.*Best streak 6m.*Peak at/);
  assert.equal((html.match(/class="fc-track"/g) || []).length, 12);
  assert.equal((html.match(/data-gold="true"/g) || []).length, 1);
});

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
