import test from 'node:test';
import assert from 'node:assert/strict';
import { dialAngle, dialPoint, nearestRotation } from '../src/admin/components/common/moreDialGeometry.js';

test('the dial maps each visible icon to its group at every menu size', () => {
  for (let n = 2; n <= 7; n++) {
    for (let i = 0; i < n; i++) {
      const radians = dialAngle(i, n) * Math.PI / 180;
      for (const width of [176, 240, 336, 380]) {
        const r = width * .4075;
        const hit = dialPoint(-Math.sin(radians) * r, Math.cos(radians) * r, width, n);
        assert.equal(hit.index, i);
        assert.ok(Math.abs(hit.rotation - dialAngle(i, n)) < .001);
      }
    }
  }
});

test('full menus have evenly spaced stops including the gap at twelve o’clock', () => {
  for (let n = 4; n <= 7; n++) {
    for (let i = 0; i < n; i++) {
      const from = dialAngle(i, n);
      const to = dialAngle((i + 1) % n, n);
      assert.ok(Math.abs(from - nearestRotation(from, to) - 360 / n) < .001);
    }
  }
});

test('the indicator takes the short route in either direction, even after several turns', () => {
  assert.equal(nearestRotation(150, -150), 210);
  assert.equal(nearestRotation(-150, 150), -210);
  assert.equal(nearestRotation(870, -150), 930);
  assert.equal(nearestRotation(-870, 150), -930);
  assert.equal(nearestRotation(-91, -90), -90);
});

test('dragging between stops moves the disc continuously and selects the nearest icon', () => {
  assert.equal(dialPoint(-10, 120, 300, 6).index, 2);
  assert.equal(dialPoint(10, 120, 300, 6).index, 3);
  assert.ok(dialPoint(-10, 120, 300, 6).rotation < dialAngle(2, 6));
  assert.equal(dialPoint(-140, -50, 300, 6).index, 1);
  assert.deepEqual(dialPoint(-140, -50, 300, 3), { rotation: dialAngle(0, 3), index: 0 });
});

test('centre, upper seam and non-rotating menus cannot accidentally change section', () => {
  for (const n of [0, 1]) assert.equal(dialPoint(120, 0, 300, n), null);
  for (const [x, y] of [[0,0], [2,-120], [-2,-120], [15,25], [72,0]]) {
    assert.equal(dialPoint(x, y, 300, 6), null);
  }
  assert.equal(dialPoint(100, -50, 300, 2), null);
  assert.equal(dialAngle(0, 1), 0);
});
