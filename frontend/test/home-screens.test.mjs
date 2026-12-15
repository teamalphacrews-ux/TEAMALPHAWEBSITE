import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { homeImage, homeMedia, screens } from '../src/saas/homeScreens.js';

test('the workspace tour exposes every published capture on each device', () => {
  const files = readdirSync(new URL('../public' + homeMedia, import.meta.url));
  const captures = files.filter(file => file.endsWith('.webp')).map(file => homeMedia + file);
  const expected = [];
  for (const [id] of screens) {
    for (const device of ['desktop', 'tablet', 'phone']) {
      expected.push(homeImage(id, device));
      // Final invoices use the studio's document styling in both app themes.
      if (id !== 'publicInvoice') expected.push(homeImage(id, device, true));
    }
  }
  assert.deepEqual(expected.sort(), captures.sort());
  assert.ok(files.includes('overview-demo.mp4'));
});
