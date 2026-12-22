import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { captureSpeech, releaseSpeech, setSpeechMuted } from '../src/admin/components/teamChat/speechCapture.js';
import { captureConstraints } from '../src/admin/components/teamChat/callQuality.js';
import { observeAudioLevel } from '../src/admin/components/teamChat/audioLevels.js';

function stub(t, key, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, key, original);
    else delete globalThis[key];
  });
}

function setup(t, { state = 'running', error, load = Promise.resolve() } = {}) {
  const track = kind => Object.assign(new EventTarget(), { kind, stop: t.mock.fn(), enabled: true });
  const mic = track('audio'), output = track('audio'), camera = track('video');
  class Stream extends EventTarget {
    constructor(tracks) { super(); this.tracks = tracks; }
    getTracks() { return this.tracks; }
    getAudioTracks() { return this.tracks.filter(x => x.kind === 'audio'); }
    getVideoTracks() { return this.tracks.filter(x => x.kind === 'video'); }
  }
  const raw = new Stream([mic, camera]);
  const getUserMedia = t.mock.fn(async () => raw);
  const node = () => ({ connect: t.mock.fn(), disconnect: t.mock.fn() });
  const input = node(), gain = { ...node(), gain: {} };
  const filter = { ...node(), frequency: {}, Q: {} };
  const close = t.mock.fn(async () => {});
  const limiter = node(), expander = { ...node(), port: { postMessage: t.mock.fn() } }, created = t.mock.fn();
  class Audio extends EventTarget {
    state = state;
    audioWorklet = { addModule: () => load };
    close = close;
    async resume() {}
    createWaveShaper() { return limiter; }
    createMediaStreamSource(stream) { return stream === raw ? input : node(); }
    createAnalyser() { return node(); }
    createBiquadFilter() { return filter; }
    createGain() { return gain; }
    createMediaStreamDestination() {
      if (error) throw error;
      return { stream: new Stream([output]) };
    }
  }
  stub(t, 'navigator', { mediaDevices: { getUserMedia } });
  stub(t, 'document', new EventTarget());
  stub(t, 'MediaStream', Stream);
  stub(t, 'AudioContext', Audio);
  stub(t, 'AudioWorkletNode', class {
    constructor(...args) { created(...args); return expander; }
  });
  return { getUserMedia, mic, camera, output, raw, close, filter, input, gain, created, expander, limiter };
}

test('one processed microphone keeps the camera and stays alive when muting removes the meter', async t => {
  const f = setup(t);
  const stream = await captureSpeech(captureConstraints('video'));
  assert.deepEqual(stream.getTracks(), [f.output, f.camera]);
  assert.equal(f.getUserMedia.mock.callCount(), 1);
  assert.equal(f.filter.type, 'highpass');
  assert.equal(f.filter.frequency.value, 78);
  const curve = f.limiter.curve;
  assert.equal(curve[768], 0.5);
  assert.ok(curve.at(-1) < 0.91 && curve.at(-1) > 0.85);
  assert.equal(curve[0], -curve.at(-1));
  assert.equal(f.expander.connect.mock.calls[0].arguments[0], f.gain.gain);
  const detach = observeAudioLevel(stream, () => {});
  setSpeechMuted(stream, true);
  detach();
  assert.equal(f.close.mock.callCount(), 0);
  assert.deepEqual([f.mic.enabled, f.output.enabled, f.camera.enabled], [false, false, true]);
  setSpeechMuted(stream, false);
  assert.equal(f.mic.enabled && f.output.enabled, true);
  const ended = t.mock.fn();
  f.output.addEventListener('ended', ended);
  f.mic.dispatchEvent(new Event('ended'));
  assert.equal(ended.mock.callCount(), 1);
  releaseSpeech(stream);
  f.mic.dispatchEvent(new Event('ended'));
  assert.equal(ended.mock.callCount(), 1);
  assert.equal(f.close.mock.callCount(), 1);
  for (const track of [f.mic, f.output, f.camera]) assert.equal(track.stop.mock.callCount(), 1);
  for (const node of [f.input, f.filter, f.gain, f.expander, f.limiter]) assert.equal(node.disconnect.mock.callCount(), 1);
});

for (const failure of [{ state: 'suspended' }, { error: new Error('Unsupported') }]) {
  test('unavailable audio routing falls back without a second mic request · ' + (failure.state || 'unsupported'), async t => {
    const f = setup(t, failure);
    const stream = await captureSpeech(captureConstraints('video'));
    assert.equal(f.getUserMedia.mock.callCount(), 1);
    assert.equal(stream, f.raw);
    assert.equal(f.close.mock.callCount(), 1);
    assert.equal(f.mic.stop.mock.callCount(), 0);
    setSpeechMuted(stream, true);
    assert.equal(f.mic.enabled, false);
    releaseSpeech(stream);
    assert.equal(f.mic.stop.mock.callCount(), 1);
  });
}

test('a missing or delayed worklet cannot block a call or reconnect a stopped microphone', async t => {
  for (const outcome of ['resolve', 'reject']) await t.test(outcome, async sub => {
    const pending = Promise.withResolvers();
    const f = setup(sub, { load: pending.promise });
    const stream = await captureSpeech(captureConstraints('video'));
    assert.equal(stream.getAudioTracks()[0], f.output);
    assert.equal(f.filter.connect.mock.calls[0].arguments[0], f.gain);
    releaseSpeech(stream);
    pending[outcome]();
    await nextTurn();
    assert.equal(f.created.mock.callCount(), 0);
    assert.equal(f.close.mock.callCount(), 1);
  });
});

test('residual noise fades softly, opens quickly and does not gate gaps between syllables', async t => {
  let Envelope;
  stub(t, 'AudioWorkletProcessor', class { port = {}; });
  stub(t, 'registerProcessor', (name, processor) => {
    assert.equal(name, 'studio-speech-envelope');
    Envelope = processor;
  });
  stub(t, 'sampleRate', 48000);
  await import('../src/admin/components/teamChat/speechProcessor.js');
  for (const rate of [44100, 48000]) {
    globalThis.sampleRate = rate;
    const processor = new Envelope();
    const input = new Float32Array(128), control = new Float32Array(128);
    const run = (seconds, amplitude) => {
      input.fill(amplitude);
      for (let i = 0; i < seconds * rate / 128; i++) processor.process([[input]], [[control]]);
      return 1 + control.at(-1);
    };
    const ambient = run(1, 0.001);
    assert.ok(ambient > 0.33 && ambient < 0.4);
    assert.ok(run(0.005, 0.03) > 0.99);
    assert.ok(run(0.1, 0.0001) > 0.99);
    assert.ok(run(1, 0.022) > 0.99);
    assert.ok(run(1, 0.001) < 0.4);
    assert.equal(processor.process([[]], [[control]]), true);
    processor.port.onmessage({ data: 'stop' });
    assert.equal(processor.process([[input]], [[control]]), false);
  }
});
