import test from 'node:test';
import assert from 'node:assert/strict';
import { observeAudioLevel, prepareAudioMeter } from '../src/admin/components/teamChat/audioLevels.js';

function setup(t, initialState = 'running') {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const contexts = [];
  class Audio {
    state = initialState;
    resume = t.mock.fn(async () => {});
    close = t.mock.fn(async () => { this.state = 'closed'; });
    constructor() { contexts.push(this); }
    createAnalyser() {
      return {
        disconnect: t.mock.fn(),
        getFloatTimeDomainData(samples) { samples.fill(this.input.amplitude); },
      };
    }
    createMediaStreamSource(stream) {
      return {
        connect(analyser) {
          analyser.input = stream;
          stream.analyser = analyser;
        },
        disconnect: stream.disconnect,
      };
    }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
  globalThis.AudioContext = Audio;
  const cleanups = [];
  t.after(() => {
    cleanups.forEach(cleanup => cleanup());
    if (original) Object.defineProperty(globalThis, 'AudioContext', original);
    else delete globalThis.AudioContext;
  });
  function observe(withAudio = true) {
    const track = { enabled: true, muted: false, readyState: 'live', stop: t.mock.fn() };
    const stream = Object.assign(new EventTarget(), {
      amplitude: 0, disconnect: t.mock.fn(), tracks: withAudio ? [track] : [],
      getAudioTracks() { return this.tracks; },
    });
    const levels = [];
    const stop = observeAudioLevel(stream, level => levels.push(level));
    cleanups.push(stop);
    return { track, stream, stop, levels, current: () => levels.at(-1) };
  }
  return { contexts, observe, tick: (ms = 60) => t.mock.timers.tick(ms) };
}

test('12 meters share one context, sample independent inputs and never stop call tracks', t => {
  const { contexts, observe, tick } = setup(t);
  prepareAudioMeter();
  const users = Array.from({ length: 12 }, () => observe());
  assert.equal(contexts.length, 1);
  users[3].stream.amplitude = 0.1;
  tick();
  assert.equal(users.filter(user => user.current() > 0).length, 1);
  assert.ok(users[3].current() > 0.75);
  for (const user of users.slice(0, 11)) { user.stop(); user.stop(); }
  assert.equal(contexts[0].close.mock.callCount(), 0);
  tick();
  assert.equal(users[3].levels.length, 2);
  assert.equal(users[11].levels.length, 3);
  users[11].stop();
  assert.equal(contexts[0].close.mock.callCount(), 1);
  for (const { stream, track } of users) {
    assert.equal(stream.disconnect.mock.callCount(), 1);
    assert.equal(stream.analyser.disconnect.mock.callCount(), 1);
    assert.equal(track.stop.mock.callCount(), 0);
  }
});

test('quiet input is gated, loud input is clamped and decays smoothly until muted or ended', t => {
  const { observe, tick } = setup(t);
  const { stream, current, track, levels } = observe();
  stream.amplitude = 0.002;
  tick();
  assert.equal(current(), 0);
  stream.amplitude = 1;
  tick();
  assert.equal(current(), 1);
  stream.amplitude = 0;
  tick();
  assert.ok(current() > 0 && current() < 1);
  tick(600);
  assert.equal(current(), 0);
  stream.amplitude = 1;
  for (const [prop, value] of [['enabled', false], ['muted', true], ['readyState', 'ended']]) {
    const previous = track[prop];
    tick();
    assert.equal(current(), 1);
    track[prop] = value;
    tick();
    assert.equal(current(), 0);
    track[prop] = previous;
  }
  const count = levels.length;
  tick();
  assert.equal(levels.length, count);
});

test('audio can arrive after video and detach without leaving a stale level or listener', t => {
  const { observe, tick, contexts } = setup(t);
  const { stream, track, current, stop } = observe(false);
  assert.equal(contexts.length, 0);
  stream.tracks = [track];
  stream.dispatchEvent(new Event('addtrack'));
  stream.amplitude = 0.25;
  tick();
  assert.equal(current(), 1);
  stream.tracks = [];
  stream.dispatchEvent(new Event('removetrack'));
  assert.equal(current(), 0);
  stop();
  stream.tracks = [track];
  stream.dispatchEvent(new Event('addtrack'));
  assert.equal(contexts.length, 1);
  assert.equal(contexts[0].state, 'closed');
});

test('a suspended context stays quiet and can recover on a user gesture', t => {
  const { observe, contexts, tick } = setup(t, 'suspended');
  const { stream, current } = observe();
  stream.amplitude = 0.25;
  tick();
  assert.equal(current(), 0);
  prepareAudioMeter();
  assert.equal(contexts[0].resume.mock.callCount(), 2);
  contexts[0].state = 'running';
  tick();
  assert.equal(current(), 1);
});

test('pending permission expires but an active observer keeps the context alive', t => {
  const { observe, contexts, tick } = setup(t);
  prepareAudioMeter();
  tick(30000);
  assert.equal(contexts[0].state, 'closed');
  prepareAudioMeter();
  observe();
  tick(31000);
  assert.equal(contexts[1].state, 'running');
});

test('missing or unavailable Web Audio never prevents a call or asks for new media', t => {
  const { observe } = setup(t);
  for (const Audio of [undefined, class { constructor() { throw new Error('Unavailable'); } }]) {
    globalThis.AudioContext = Audio;
    prepareAudioMeter();
    const { current, stop } = observe();
    assert.equal(current(), 0);
    stop();
  }
});
