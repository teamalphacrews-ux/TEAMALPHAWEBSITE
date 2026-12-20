import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { homeImage, homeMedia, openingImageSet, screens } from '../src/saas/homeScreens.js';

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

test('opening previews use smaller files and keep their full-size source', () => {
  const opening = [
    ['overview', 'phone', true], ['project', 'phone'], ['finance', 'phone'],
    ['calendar', 'tablet'], ['tasks', 'tablet'],
  ];
  const bytes = pathname => statSync(new URL('../public' + pathname, import.meta.url)).size;
  for (const capture of opening) {
    const candidates = openingImageSet(...capture).split(', ').map(candidate => candidate.split(' '));
    const [small, medium, full] = candidates;
    assert.deepEqual(candidates.map(([, width]) => width), capture[1] === 'tablet'
      ? ['320w', '560w', '1230w'] : ['256w', '480w', '786w']);
    assert.equal(full[0], homeImage(...capture));
    assert.ok(bytes(small[0]) < bytes(medium[0]));
    assert.ok(bytes(medium[0]) < bytes(full[0]));
  }
});
