import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import {
  captureMode, commercialScreenGroups, hasVisionCapture, heroImageSet, homeImage, homeMedia,
  openingImageSet, openingScreens, overviewVideo, screens, visionMedia,
} from '../src/saas/homeScreens.js';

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

test('client views have their own Vision, Day and Dark captures while the public invoice stays fixed', () => {
  const clients = ['smartLink', 'sharedQuote', 'clientQuote', 'clientInvoice', 'clientPayments', 'clientDelivery'];
  for (const device of ['desktop', 'tablet', 'phone']) {
    for (const mode of ['vision', 'light', 'dark']) {
      const suffix = mode === 'vision' ? '' : '-' + mode;
      for (const id of clients) {
        const version = ['smartLink', 'sharedQuote'].includes(id) ? '4' : '3';
        assert.equal(homeImage(id, device, mode), visionMedia + id + suffix + '-' + device + '.webp?v=' + version);
      }
      assert.equal(homeImage('publicInvoice', device, mode), visionMedia + 'publicInvoice-' + device + '.webp?v=2');
      assert.equal(homeImage('overview', device, mode), visionMedia + 'overview' + suffix + '-' + device + '.webp?v=20261228');
    }
  }
});

test('commercial tour serves current device, client, poster and walkthrough assets in every appearance', () => {
  const current = commercialScreenGroups.flatMap(([, group]) => group.map(([id]) => id));
  assert.equal(new Set(current).size, 37);
  assert.ok(current.includes('team-chat'));
  const modes = ['vision', 'light', 'dark'];
  const files = new Set();
  function check(url) {
    const path = new URL(url, 'https://studioxos.com').pathname;
    assert.ok(path.startsWith(visionMedia), path);
    files.add(path.slice(visionMedia.length));
  }
  assert.equal(current.filter(hasVisionCapture).length, 36);
  for (const id of current) {
    for (const device of ['desktop', 'tablet', 'phone']) {
      const sources = new Set(modes.map(mode => homeImage(id, device, mode)));
      const fixed = id === 'publicInvoice';
      assert.equal(sources.size, fixed ? 1 : 3, id);
      for (const mode of modes) assert.equal(captureMode(id, mode), fixed ? 'document' : mode, id);
      sources.forEach(check);
    }
  }
  assert.equal(files.size, 327);
  for (const mode of modes) {
    for (const id of ['overview', 'project', 'finance', 'calendar', 'tasks']) {
      const device = ['calendar', 'tasks'].includes(id) ? 'tablet' : 'phone';
      const urls = openingImageSet(id, device, mode).split(', ').map(candidate => candidate.split(' ')[0]);
      assert.equal(urls[2], homeImage(id, device, mode));
      urls.forEach(check);
    }
    for (const [device, ids] of [
      ['desktop', ['overview', 'calendar', 'smartLink']],
      ['phone', ['overview', 'project', 'shoot', 'clientDelivery']],
    ]) {
      for (const id of ids) {
        const candidates = heroImageSet(id, device, mode).split(', ').map(candidate => candidate.split(' '));
        assert.deepEqual(candidates.map(([, width]) => width), device === 'desktop'
          ? ['480w', '960w', '1440w', '2160w'] : ['256w', '480w', '786w']);
        assert.equal(candidates.at(-1)[0], homeImage(id, device, mode));
        const sizes = candidates.map(([url]) => {
          check(url);
          return statSync(new URL('../public' + url, import.meta.url)).size;
        });
        assert.ok(sizes.slice(1).every((size, i) => size > sizes[i]), [id, device, mode].join(' '));
      }
    }
    assert.ok(overviewVideo(mode).endsWith('.mp4?v=20261228'));
    check(overviewVideo(mode));
  }
  assert.equal(files.size, 399);
  assert.deepEqual([...files].sort(), readdirSync(new URL('../public' + visionMedia, import.meta.url)).sort());
});

test('all five Experience screens have phone images in each theme and only use published thumbnail sizes', () => {
  assert.deepEqual(openingScreens.map(screen => screen.key), ['overview', 'project', 'finance', 'calendar', 'tasks']);
  for (const { key } of openingScreens) {
    for (const mode of ['vision', 'light', 'dark']) {
      const src = homeImage(key, 'phone', mode);
      const set = openingImageSet(key, 'phone', mode);
      const sources = set ? set.split(', ').map(item => item.split(' ')[0]) : [src];
      assert.equal(sources.at(-1), src);
      assert.equal(sources.length, ['calendar', 'tasks'].includes(key) ? 1 : 3);
      for (const url of sources) assert.ok(statSync(new URL('../public' + url, import.meta.url)).size > 0, url);
    }
  }
});
