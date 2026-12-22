import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatAlertAudio } from '../src/admin/components/teamChat/chatAlertAudio.js';
import { createNotificationAudio, notificationTone } from '../src/utils/studioNotifications.js';

function setup(overrides = {}) {
  const contexts = [], notes = [], vibrations = [], timers = new Map();
  let nextId = 0;
  const audio = createNotificationAudio(() => {
    const context = {
      state: 'suspended', currentTime: 10, resumes: 0,
      async resume() { this.resumes++; this.state = 'running'; },
      createOscillator() {
        const note = {
          frequency: {}, stops: [],
          connect(gain) { this.gain = gain; },
          start(time) { this.startTime = time; },
          stop(time) { this.stops.push(time); },
          disconnect() { this.disconnected = true; },
        };
        notes.push(note);
        return note;
      },
      createGain() {
        return {
          connect() {}, disconnect() { this.disconnected = true; },
          gain: {
            setValueAtTime() {}, exponentialRampToValueAtTime() {},
            linearRampToValueAtTime(value) { this.peak = value; },
          },
        };
      },
    };
    contexts.push(context);
    return context;
  });
  const alerts = createChatAlertAudio({
    audio,
    vibrate(pattern) { vibrations.push(pattern); return true; },
    repeat(fn, ms) { const id = nextId++; timers.set(id, { fn, ms }); return id; },
    cancelRepeat(id) { timers.delete(id); },
    ...overrides,
  });
  return { alerts, audio, contexts, notes, vibrations, timers };
}

test('a gesture resumes suspended and interrupted audio and replaces a closed context', async () => {
  const { alerts, contexts, notes, vibrations } = setup();
  assert.equal(alerts.ready(), false);
  alerts.message('soft', 25);
  assert.deepEqual(vibrations, [55]);
  assert.equal(contexts.length, 0);
  assert.equal(await alerts.unlock(), true);
  assert.equal(notes.length, 0);
  contexts[0].state = 'interrupted';
  assert.equal(alerts.ready(), false);
  assert.equal(await alerts.unlock(), true);
  assert.equal(contexts[0].resumes, 2);
  contexts[0].state = 'closed';
  assert.equal(await alerts.unlock(), true);
  assert.equal(contexts.length, 2);
});

test('a message uses one preferred chime and a brief buzz without a timer', async () => {
  const { alerts, notes, vibrations, timers } = setup();
  await alerts.unlock();
  alerts.message('soft', 0);
  alerts.ring(-1);
  assert.equal(notes.length, 0);
  assert.deepEqual(vibrations, []);
  alerts.message('soft', 25);
  assert.deepEqual(notes.map(note => note.frequency.value), [440, 550]);
  assert.deepEqual(notes.map(note => note.startTime), [10, 10.09]);
  assert.equal(notes[0].gain.gain.peak, .03);
  assert.deepEqual(vibrations, [55]);
  assert.equal(timers.size, 0);
  notes[0].onended();
  alerts.stop();
  assert.equal(notes[0].stops.length, 1);
  assert.equal(notes[1].stops.at(-1), undefined);
  assert.ok(notes.every(note => note.disconnected && note.gain.disconnected));
  assert.deepEqual(vibrations, [55, 0]);
});

test('a ringing call owns a single repeating alert and stop cancels even queued callbacks', async () => {
  const { alerts, audio, notes, vibrations, timers } = setup();
  await alerts.unlock();
  audio.play(notificationTone('bell'), 50); // The shared topbar alert must stay independent.
  alerts.ring(50);
  alerts.ring(70);
  alerts.message('chime', 75);
  assert.equal(timers.size, 1);
  const { fn, ms } = timers.get(0);
  assert.equal(ms, 2200);
  assert.deepEqual(notes.slice(2).map(note => note.frequency.value), [523.25, 783.99]);
  fn();
  assert.equal(notes.length, 6);
  assert.equal(notes[4].gain.gain.peak, .7 * .12);
  alerts.stop();
  alerts.stop();
  assert.equal(timers.size, 0);
  fn();
  assert.equal(notes.length, 6);
  assert.deepEqual(vibrations, [[140, 90, 160], [140, 90, 160], 0]);
  assert.ok(notes.slice(2).every(note => note.disconnected && note.gain.disconnected && note.stops.at(-1) === undefined));
  assert.ok(notes.slice(0, 2).every(note => !note.disconnected));
  assert.equal(audio.ready(), true);
  alerts.ring(60);
  fn();
  assert.equal(notes.length, 8);
  alerts.ring(0);
  assert.equal(timers.size, 0);
});

test('destroy is permanent and a delayed unlock cannot replay an ended call', async () => {
  const { alerts, contexts, notes, vibrations, timers } = setup();
  const unlock = alerts.unlock();
  alerts.ring(60);
  const { fn } = timers.get(0);
  alerts.destroy();
  assert.equal(await unlock, false);
  assert.equal(alerts.ready(), false);
  assert.equal(await alerts.unlock(), false);
  fn();
  alerts.message('bell', 75);
  alerts.ring(50);
  assert.equal(timers.size, 0);
  assert.deepEqual(vibrations, [[140, 90, 160], 0]);
  assert.equal(notes.length, 2);
  assert.ok(notes.every(note => note.disconnected && note.gain.disconnected));
  assert.equal(contexts[0].state, 'running');
});

test('missing or blocked output devices fail quietly without requesting media', async () => {
  const { alerts, timers } = setup({
    audio: createNotificationAudio(() => { throw new Error('Playback blocked'); }),
    vibrate() { throw new Error('Vibration blocked'); },
  });
  assert.equal(await alerts.unlock(), false);
  alerts.message('chime', 50);
  alerts.ring(50);
  timers.get(0).fn();
  alerts.destroy();
  assert.equal(timers.size, 0);
});
