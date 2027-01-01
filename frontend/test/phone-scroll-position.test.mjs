import { test } from 'node:test';
import assert from 'node:assert/strict';
import { watchPhonePosition } from '../src/admin/components/common/phoneScrollPosition.js';

function viewport() {
  const doc = new EventTarget();
  doc.onscrollend = null;
  doc.defaultView = new EventTarget();
  doc.defaultView.navigation = new EventTarget();
  return { ownerDocument: doc, scrollTop: 0 };
}

test('native iOS records the settled position and the position when navigation interrupts a swipe', () => {
  const page = viewport();
  const doc = page.ownerDocument;
  const win = doc.defaultView;
  const remembered = [];
  const stop = watchPhonePosition(page, () => remembered.push(page.scrollTop), true);
  for (let i = 1; i <= 120; i++) {
    page.scrollTop = i;
    win.dispatchEvent(new Event('scroll'));
  }
  assert.deepEqual(remembered, []);
  doc.dispatchEvent(new Event('scrollend'));
  page.scrollTop = 151;
  win.navigation.dispatchEvent(new Event('navigate'));
  assert.deepEqual(remembered, [120, 151]);
  stop();
  doc.dispatchEvent(new Event('scrollend'));
  win.navigation.dispatchEvent(new Event('navigate'));
  assert.equal(remembered.length, 2);
});

test('web and older shells retain scroll tracking and unregister it on page change', () => {
  for (const mode of ['web', 'no scrollend', 'no navigation']) {
    const page = viewport();
    const doc = page.ownerDocument;
    if (mode === 'no scrollend') delete doc.onscrollend;
    if (mode === 'no navigation') delete doc.defaultView.navigation;
    let saves = 0;
    const stop = watchPhonePosition(page, () => saves++, mode !== 'web');
    doc.defaultView.dispatchEvent(new Event('scroll'));
    assert.equal(saves, 1, mode);
    stop();
    doc.defaultView.dispatchEvent(new Event('scroll'));
    assert.equal(saves, 1, mode);
  }
});
