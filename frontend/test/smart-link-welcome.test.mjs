import assert from 'node:assert/strict';
import test from 'node:test';
import { eventWish, hasOpenedWelcome, rememberWelcome, welcomeKey } from '../src/utils/smartLinkWelcome.js';

const quote = {
  _id: 'quote-1', sharedAt: '2026-04-02T01:00:00.000Z', status: 'Sent',
  clientName: 'Sample Client', title: 'A wedding', token: 'private-share-link',
};

test('a single issued link retains its welcome state through edits and acceptance', () => {
  const key = welcomeKey(quote);
  assert.equal(key, 'studioxos.client.welcome.quote-1.2026-04-02T01:00:00.000Z');
  assert.equal(welcomeKey({ ...quote, status: 'Accepted', title: 'Revised title', revision: 4 }), key);
  assert.notEqual(welcomeKey({ ...quote, _id: 'quote-2' }), key);
  assert.notEqual(welcomeKey({ ...quote, sharedAt: '2026-04-15' }), key);
});

test('unshared, expired and unidentified documents have no intro', () => {
  for (const status of ['Expired', 'Draft', 'Cancelled', '']) {
    assert.equal(welcomeKey({ ...quote, status }), null);
  }
  assert.equal(welcomeKey({ status: 'Sent' }), null);
  assert.equal(hasOpenedWelcome(null), true);
});

test('only an explicit open or skip writes a flag, isolated to its link', t => {
  const data = new Map();
  const key = welcomeKey(quote);
  globalThis.window = { localStorage: { getItem: k => data.get(k), setItem: (k, v) => data.set(k, v) } };
  t.after(() => { delete globalThis.window; });
  assert.equal(hasOpenedWelcome(key), false);
  assert.equal(data.size, 0);
  rememberWelcome(key);
  assert.deepEqual([...data], [[key, '1']]);
  assert.equal(hasOpenedWelcome(key), true);
  assert.equal(hasOpenedWelcome(welcomeKey({ ...quote, _id: 'quote-2' })), false);
});

test('session fallback works when local storage is blocked, and neither store is required', t => {
  const data = new Map();
  const key = welcomeKey(quote);
  globalThis.window = {
    get localStorage() { throw new Error('Access denied'); },
    sessionStorage: { getItem: k => data.get(k), setItem: (k, v) => data.set(k, v) },
  };
  t.after(() => { delete globalThis.window; });
  rememberWelcome(key);
  assert.equal(hasOpenedWelcome(key), true);
  delete window.sessionStorage;
  assert.doesNotThrow(() => rememberWelcome(key));
  assert.equal(hasOpenedWelcome(key), false);
});

test('the public occasion selects the greeting, including compound event names', () => {
  for (const [title, kind] of [
    ['Pre-wedding shoot', /before/], ['Wedding Anniversary', /anniversary/],
    ['NIKAH', /wedding day/], ['Roka ceremony', /engagement/],
    ['First birthday', /birthday/], ['Maternity photos', /little one/],
    ['Naming ceremony', /first moments/], ['Convocation', /graduation/],
    ['Corporate summit', /successful event/],
  ]) assert.match(eventWish(title), kind);
});

test('unspecified occasions and delivered projects avoid unsupported event details', () => {
  assert.equal(eventWish('Collection 2026'), eventWish());
  assert.equal(eventWish('wedding', true), eventWish('engagement', true));
  assert.doesNotMatch(eventWish('Wedding', true), /wedding day/i);
});
