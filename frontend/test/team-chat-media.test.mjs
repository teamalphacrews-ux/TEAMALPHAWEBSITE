import test from 'node:test';
import { captureConstraints } from '../src/admin/components/teamChat/callQuality.js';
import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import {
  elapsed, fileProblem, formatSize, MAX_BYTES, MAX_SECONDS, recordVoice,
} from '../src/admin/components/teamChat/mediaSupport.js';

test('media pickers match allowed formats and the 8 MiB limit', () => {
  const check = (mode, type, size = 42) => fileProblem({ type, size }, mode);
  for (const type of ['image/jpeg', 'image/png', 'image/gif', 'image/webp']) {
    assert.equal(check('camera', type), '');
    assert.equal(check('photo', type), '');
  }
  for (const type of ['audio/x-m4a', 'audio/mp4', 'audio/mpeg', 'audio/webm;codecs=opus', 'audio/ogg']) {
    assert.equal(check('voice', type), '');
    assert.equal(check('file', type), '');
  }
  assert.equal(check('file', 'application/pdf'), '');
  assert.equal(check('photo', 'video/mp4', 8388608), '');
  assert.match(check('photo', 'video/mp4', 8388609), /larger/);
  assert.match(check('photo', 'image/jpeg', 0), /empty/);
  assert.match(check('photo', 'image/svg+xml'), /supported/);
  assert.match(check('voice', 'video/mp4'), /supported/);
  assert.match(check('file', 'text/html'), /supported/);
  assert.match(check('camera', 'application/pdf'), /supported/);
  assert.equal(elapsed(MAX_SECONDS), '05:00');
  assert.equal(formatSize(MAX_BYTES), '8.0 MB');
});

function setup(t, { mime = 'audio/webm;codecs=opus', access, empty } = {}) {
  const streams = [], states = [], times = [], errors = [], files = [];
  const track = { enabled: true, stop: t.mock.fn() };
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] };
  const getUserMedia = t.mock.fn(access || (() => Promise.resolve(stream)));
  let recorder;
  class Recorder {
    static isTypeSupported(type) { return type === mime; }
    constructor(source, options) {
      assert.equal(source, stream);
      assert.equal(options.audioBitsPerSecond, 96000);
      recorder = this;
      this.mimeType = options.mimeType;
    }
    start() { this.state = 'recording'; }
    pause() { this.state = 'paused'; }
    resume() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      queueMicrotask(() => {
        this.ondataavailable({ data: new Blob(empty ? [] : ['end']) });
        this.onstop();
      });
    }
  }
  function install(key, value) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  install('navigator', { mediaDevices: { getUserMedia } });
  install('MediaRecorder', Recorder);
  const session = recordVoice({
    onStream: stream => streams.push(stream),
    onState: value => states.push(value), onTime: value => times.push(value),
    onError: value => errors.push(value), onFile: value => files.push(value),
  });
  t.after(session.discard);
  return { track, stream, streams, states, times, errors, files, session, getUserMedia, get recorder() { return recorder; } };
}

test('capture pauses, resumes and preserves final audio bytes for review', async t => {
  const m = setup(t);
  await nextTurn();
  assert.deepEqual(m.getUserMedia.mock.calls[0].arguments, [captureConstraints('voice')]);
  assert.deepEqual(m.streams, [m.stream]);
  m.recorder.ondataavailable({ data: new Blob(['start']) });
  m.session.toggle();
  assert.equal(m.track.enabled, false);
  m.session.toggle();
  assert.equal(m.track.enabled, true);
  assert.equal(m.files.length, 0);
  m.session.finish();
  m.session.finish();
  await nextTurn();
  assert.deepEqual(m.streams, [m.stream, null]);
  assert.deepEqual(m.states, ['requesting', 'recording', 'paused', 'recording', 'finishing']);
  assert.deepEqual(m.errors, []);
  assert.equal(m.files.length, 1);
  assert.equal(m.files[0].type, 'audio/webm');
  assert.equal(m.files[0].name, 'Voice note.webm');
  assert.equal(await m.files[0].text(), 'startend');
  assert.equal(m.track.stop.mock.callCount(), 1);
});

test('time limit excludes pauses and supports MP4 audio', async t => {
  let now = 0, tick;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'setInterval', fn => { tick = fn; });
  const m = setup(t, { mime: 'audio/mp4' });
  await nextTurn();
  now += 4000;
  m.session.toggle();
  now += 360000;
  tick();
  m.session.toggle();
  tick();
  assert.deepEqual(m.times, [4]);
  now += 296000;
  tick();
  await nextTurn();
  assert.equal(m.times.at(-1), MAX_SECONDS);
  assert.equal(m.files[0].name, 'Voice note.m4a');
  assert.equal(m.files[0].type, 'audio/mp4');
  assert.equal(m.track.stop.mock.callCount(), 1);
});

test('cancel while permission is pending releases late access without recording', async t => {
  const pending = Promise.withResolvers();
  const m = setup(t, { access: () => pending.promise });
  m.session.discard();
  pending.resolve(m.stream);
  await nextTurn();
  assert.equal(m.track.stop.mock.callCount(), 1);
  assert.deepEqual(m.states, ['requesting']);
  assert.equal(m.recorder, undefined);
  assert.deepEqual(m.streams, []);
  assert.deepEqual(m.files, []);
  assert.deepEqual(m.errors, []);
});

test('cancel during capture ignores queued audio events', async t => {
  const m = setup(t);
  await nextTurn();
  m.session.discard();
  await nextTurn();
  assert.equal(m.track.stop.mock.callCount(), 1);
  assert.equal(m.recorder.state, 'inactive');
  assert.deepEqual(m.streams, [m.stream, null]);
  assert.deepEqual(m.files, []);
  assert.deepEqual(m.errors, []);
});

test('microphone loss cancels the voice note and offers a clear retry', async t => {
  const m = setup(t);
  await nextTurn();
  m.track.onended();
  await nextTurn();
  assert.equal(m.track.stop.mock.callCount(), 1);
  assert.equal(m.recorder.state, 'inactive');
  assert.deepEqual(m.streams, [m.stream, null]);
  assert.deepEqual(m.files, []);
  assert.match(m.errors[0], /Microphone disconnected/);
});

test('unsupported format avoids a permission request', async t => {
  const m = setup(t, { mime: 'audio/wav' });
  await nextTurn();
  assert.equal(m.getUserMedia.mock.callCount(), 0);
  assert.match(m.errors[0], /format/);
});

test('microphone denial gives a retry path', async t => {
  const m = setup(t, { access: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')) });
  await nextTurn();
  assert.match(m.errors[0], /denied/);
  assert.deepEqual(m.files, []);
});

test('oversized chunks and empty recordings stop capture and never create an upload', async t => {
  for (const empty of [false, true]) {
    await t.test(empty ? 'empty' : 'oversized', async sub => {
      const m = setup(sub, { empty });
      await nextTurn();
      if (empty) m.session.finish();
      else m.recorder.ondataavailable({ data: { size: MAX_BYTES + 1 } });
      await nextTurn();
      assert.match(m.errors[0], empty ? /empty/ : /8 MB/);
      assert.equal(m.track.stop.mock.callCount(), 1);
      assert.deepEqual(m.files, []);
    });
  }
});
