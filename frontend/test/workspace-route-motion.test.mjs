import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { buildSync } from 'esbuild';

const { outputFiles } = buildSync({
  entryPoints: [fileURLToPath(new URL('../src/admin/components/common/workspaceRouteMotion.js', import.meta.url))],
  bundle: true, write: false, format: 'cjs',
  define: { 'import.meta.env': JSON.stringify({ VITE_STUDIO_DEPLOYMENT: 'commercial' }) },
});

function fixture() {
  const observers = new Map();
  class MutationObserver {
    constructor(callback) { this.callback = callback; }
    observe(target) { this.target = target; observers.set(target, this.callback); }
    disconnect() { observers.delete(this.target); }
  }
  const media = new EventTarget();
  const document = Object.assign(new EventTarget(), {
    documentElement: { dataset: {} }, querySelector: () => null,
  });
  const window = { matchMedia: () => media, innerHeight: 800 };
  const main = { children: [], closest: () => null, querySelector: () => null };
  const animations = [], cards = [];
  let reads = 0;
  class Element {
    constructor(className) { this.name = className; this.nodeType = 1; }
    matches(selector) { return selector.split(',').includes(this.name); }
    querySelector() { return null; }
    querySelectorAll() { return cards; }
    getClientRects() { reads++; return [{}]; }
    getBoundingClientRect() { reads++; return { top: 10, bottom: 15, width: 20, height: 5 }; }
    animate(frames, timing) {
      const animation = { timing, cancel() { this.cancelled = true; } };
      animations.push(animation);
      return animation;
    }
  }
  const module = { exports: {} };
  runInNewContext(outputFiles[0].text, { module, document, window, Element, MutationObserver, setTimeout, clearTimeout });
  const mutate = (addedNodes, removedNodes = []) => observers.get(main)?.([{ addedNodes, removedNodes }]);
  return { ...module.exports, main, document, media, observers, cards, animations, Element, mutate, reads: () => reads };
}

test('Overview, records, tasks and dock arrivals stop measuring once the page is visible', t => {
  for (const name of ['.sx-studio-desk', '.record-desk', '.sx-task-page', '.phone-destination']) {
    const s = fixture();
    const fromPhoneDock = name === '.phone-destination';
    const loading = new s.Element('.studio-loading');
    s.main.children = [loading];
    t.after(s.enterWorkspacePage(s.main, 1, { fromPhoneDock }));
    assert.equal(s.animations.length, 0);
    const page = new s.Element(name);
    s.main.children = [page];
    s.mutate([page], [loading]);
    assert.equal(s.animations.length, 1);
    assert.equal(s.animations[0].id, 'studio-route-enter');
    if (fromPhoneDock) assert.ok(s.animations[0].timing.duration <= 200);
    assert.equal(s.observers.has(s.main), false);
    const initialReads = s.reads();
    s.mutate([new s.Element('.studio-card')]);
    assert.equal(s.reads(), initialReads);
    s.media.matches = true;
    s.media.dispatchEvent(new Event('change'));
    assert.ok(s.animations[0].cancelled);
    assert.equal(s.observers.size, 0);
  }
});

test('animated counters cause no layout reads while late cards still animate once', t => {
  const s = fixture();
  s.main.children = [new s.Element('.workspace')];
  t.after(s.enterWorkspacePage(s.main, 1));
  const start = s.reads();
  for (let i = 0; i < 120; i++) s.mutate([{ nodeType: 3 }], [{ nodeType: 3 }]);
  assert.equal(s.reads(), start);
  const card = new s.Element('.studio-card');
  s.cards.push(card);
  s.mutate([card]);
  s.mutate([new s.Element('.badge')]);
  assert.deepEqual(s.animations.map(animation => animation.id), ['studio-route-enter', 'studio-route-card-enter']);
});

test('overlay focus cancels a running entrance after card collection ends', t => {
  const s = fixture();
  s.main.children = [new s.Element('.sx-studio-desk')];
  t.after(s.enterWorkspacePage(s.main, 1));
  s.document.closest = () => null;
  s.document.dispatchEvent(new Event('focusin'));
  assert.ok(!s.animations[0].cancelled);
  s.document.closest = selector => selector.includes('[aria-modal="true"]');
  s.document.dispatchEvent(new Event('focusin'));
  assert.ok(s.animations[0].cancelled);
  assert.equal(s.observers.size, 0);
});

test('reduced motion, hidden tabs and active editors skip the entrance', () => {
  for (const reason of ['system', 'workspace', 'hidden', 'editor']) {
    const s = fixture();
    s.main.children = [new s.Element('.workspace')];
    if (reason === 'system') s.media.matches = true;
    if (reason === 'workspace') s.document.documentElement.dataset.studioMotion = 'reduced';
    if (reason === 'hidden') s.document.hidden = true;
    if (reason === 'editor') s.main.querySelector = selector => selector === '.quote-builder';
    s.enterWorkspacePage(s.main, 1);
    assert.equal(s.animations.length, 0);
    assert.equal(s.observers.size, 0);
  }
});

test('the short dock path excludes browser history and other navigation', () => {
  const { isPhoneDockNavigation } = fixture();
  const tapped = { state: { studioPhoneDock: true } };
  assert.equal(isPhoneDockNavigation(tapped, 'PUSH'), true);
  assert.equal(isPhoneDockNavigation(tapped, 'POP'), false);
  assert.equal(isPhoneDockNavigation({ state: null }, 'PUSH'), false);
});

test('iOS links use a single short entrance without measuring incoming rows', t => {
  const s = fixture();
  s.document.documentElement.dataset.studioNative = 'ios';
  s.main.children = [new s.Element('.workspace')];
  s.cards.push(new s.Element('.studio-card'));
  t.after(s.enterWorkspacePage(s.main, 1));
  assert.equal(s.animations.length, 1);
  assert.ok(s.animations[0].timing.duration <= 150);
  assert.equal(s.observers.has(s.main), false);
  const before = s.reads();
  s.mutate(s.cards);
  assert.equal(s.reads(), before);
});
