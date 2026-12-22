import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createChatAlerts } from '../src/admin/components/teamChat/chatAlerts.js';

const start = Date.parse('2026-12-22T18:00:00Z'); // 23:30 in the studio.
const prefs = {
  notificationSound: true, notificationCategories: ['messages'],
  notificationVolume: 50, notificationTone: 'soft',
};
const peer = { id: '0123456789abcdef12345678', name: 'Alex' };
const room = (latest, props = {}) => ({
  key: 'dm_' + peer.id, latest: String(latest).padStart(24, '0'),
  updatedAt: new Date(start).toISOString(), unread: true, muted: false, archived: false, ...props,
});
const call = (props = {}) => ({
  id: 'incoming', incoming: true, kind: 'voice', phase: 'ringing', expiresAt: start + 10_000, peer, ...props,
});
const group = (props = {}) => room(1, {
  key: 'general', groupCall: { id: 'meeting', startedAt: start, joined: false, ...props },
});

function setup(t, { preferences, claim = async items => items } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = start;
  const events = { messages: [], rings: [], calls: [], groups: [], ringing: false, destroyed: false };
  const alerts = createChatAlerts({
    now: () => now, claim,
    onCall: value => events.calls.push(value),
    onGroup: value => events.groups.push(value),
    audio: {
      message: (tone, volume) => events.messages.push([tone, volume]),
      ring(volume) {
        // The audio engine keeps a single repeating timer for a live call.
        if (!events.ringing) events.rings.push(volume);
        events.ringing = true;
      },
      stop() { events.ringing = false; },
      destroy() { events.destroyed = true; events.ringing = false; },
    },
  });
  const configure = overrides => alerts.configure({ ...prefs, ...overrides }, 'Asia/Kolkata');
  configure(preferences);
  const receive = async (rooms, direct, serverTime = now) => {
    alerts.receive({ serverTime, rooms, call: direct });
    await nextTurn();
  };
  const tick = async ms => { now += ms; t.mock.timers.tick(ms); await nextTurn(); };
  return { alerts, events, receive, configure, tick };
}

test('only a new unread message sounds, never initial history, repeated snapshots or own posts', async t => {
  const { receive, events } = setup(t);
  await receive([room(1)]);
  await receive([room(1)]);
  await receive([room(2, { unread: false })]);
  await receive([room(3, { updatedAt: new Date(start - 86400000).toISOString() })]);
  assert.deepEqual(events.messages, []);
  await receive([room(4)]);
  await receive([room(4)]);
  await receive([room(2)]); // Deleting a message can reveal a previous unread post.
  await receive([room(4)]);
  await receive([room(5, { cleared: true })]);
  await receive([room(6)], undefined, start - 100);
  assert.deepEqual(events.messages, [['soft', 50]]);
});

test('turning sounds on retains the silent baseline and plays only the next message', async t => {
  const { receive, events, configure } = setup(t, { preferences: { notificationSound: false } });
  await receive([room(1)]);
  await receive([room(2)]);
  configure({});
  await receive([room(3)]);
  assert.deepEqual(events.messages, [['soft', 50]]);
});

test('muted and archived rooms do not replay old notifications when restored', async t => {
  const { receive, events } = setup(t);
  await receive([room(1)]);
  await receive([room(2, { muted: true })]);
  await receive([room(2)]);
  await receive([room(3, { archived: true })]);
  await receive([room(3)]);
  assert.deepEqual(events.messages, []);
  await receive([room(4)]);
  assert.equal(events.messages.length, 1);
});

test('message claims use stable IDs and respect another tab claiming the same notification', async t => {
  const claim = t.mock.fn(async () => []);
  const { receive, events } = setup(t, { claim });
  await receive([room(1)]);
  await receive([room(2)]);
  assert.deepEqual(claim.mock.calls.flatMap(({ arguments: [items] }) => items.map(item => item._id)), [room(2).latest]);
  assert.deepEqual(events.messages, []);
});

for (const [label, preferences] of [
  ['sounds disabled', { notificationSound: false }],
  ['messages deselected', { notificationCategories: ['tasks'] }],
  ['zero volume', { notificationVolume: 0 }],
  ['overnight quiet hours in the studio timezone', { quietHoursEnabled: true, quietHoursStart: '22:00', quietHoursEnd: '07:00' }],
]) {
  test('messages and incoming calls stay silent with ' + label, async t => {
    const { events, receive } = setup(t, { preferences });
    await receive([room(1)]);
    await receive([room(2)]);
    await receive([room(2)], call());
    assert.deepEqual(events.messages, []);
    assert.deepEqual(events.rings, []);
  });
}

test('fresh incoming call rings on first view, stops on dismissal and never restarts for the dismissed ID', async t => {
  const { alerts, receive, events } = setup(t);
  await receive([room(1)], call());
  assert.equal(events.calls.at(-1)?.id, 'incoming');
  assert.deepEqual(events.messages, []);
  assert.deepEqual(events.rings, [50]);
  await receive([room(1)], call());
  assert.deepEqual(events.rings, [50]);
  alerts.dismiss('incoming');
  assert.equal(events.ringing, false);
  await receive([room(1)], call());
  assert.deepEqual(events.rings, [50]);
  await receive([room(1)], call({ id: 'another', kind: 'video' }));
  assert.equal(events.calls.at(-1)?.id, 'another');
  assert.deepEqual(events.rings, [50, 50]);
  await receive([room(1)]);
  assert.equal(events.ringing, false);
  assert.equal(events.calls.at(-1), null);
});

test('a muted or archived direct conversation cannot ring, and switching off sound stops a live ring', async t => {
  const { receive, configure, events } = setup(t);
  await receive([room(1, { muted: true })], call());
  await receive([room(1, { archived: true })], call());
  assert.deepEqual(events.rings, []);
  await receive([room(1)], call());
  assert.equal(events.ringing, true);
  configure({ notificationSound: false });
  assert.equal(events.ringing, false);
  assert.equal(events.calls.at(-1), null);
});

test('outgoing, answered and expired calls stay silent and a live invitation expires even without a new snapshot', async t => {
  const { receive, events, tick } = setup(t);
  await receive([room(1)], call({ id: 'out', incoming: false }));
  await receive([room(1)], call({ id: 'answered', phase: 'connected' }));
  await receive([room(1)], call({ id: 'expired', expiresAt: start - 1 }));
  assert.deepEqual(events.rings, []);
  await receive([room(1)], call());
  await tick(9500);
  assert.equal(events.ringing, true);
  await tick(501);
  assert.equal(events.ringing, false);
  assert.equal(events.calls.at(-1), null);
});

test('a fresh group invitation alerts once, excluding calls already joined and stale calls', async t => {
  const { events, receive } = setup(t);
  await receive([room(1, { key: 'general' })]);
  await receive([group({ id: 'mine', joined: true })]);
  await receive([group({ id: 'old', startedAt: start - 3600000 })]);
  assert.deepEqual(events.groups, []);
  assert.deepEqual(events.messages, []);
  await receive([group()]);
  await receive([group()]);
  await receive([group({ joined: true })]);
  assert.deepEqual(events.groups.map(item => item.key), ['general']);
  assert.deepEqual(events.messages, [['bell', 50]]);
  assert.equal(events.ringing, false);
});

test('pausing silences the call and resets message history, destroying alerts stops further playback', async t => {
  const { alerts, receive, events } = setup(t);
  await receive([room(1)], call());
  assert.equal(events.ringing, true);
  alerts.pause();
  assert.equal(events.ringing, false);
  await receive([room(2)]);
  assert.deepEqual(events.messages, []);
  await receive([room(3)]);
  assert.deepEqual(events.messages, [['soft', 50]]);
  await receive([room(3)], call({ id: 'new' }));
  assert.equal(events.ringing, true);
  alerts.destroy();
  assert.equal(events.destroyed, true);
  assert.equal(events.ringing, false);
  await receive([room(4)], call({ id: 'late' }));
  assert.equal(events.ringing, false);
  assert.equal(events.messages.length, 1);
});

test('a pending message claim cannot play after the page is hidden', async t => {
  let release;
  const claim = items => new Promise(resolve => { release = () => resolve(items); });
  const { alerts, receive, events } = setup(t, { claim });
  await receive([room(1)]);
  await receive([room(2)]);
  alerts.pause();
  release();
  await nextTurn();
  assert.deepEqual(events.messages, []);
});
