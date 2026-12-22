import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { captureConstraints, resizeCapture, tunePeer } from '../src/admin/components/teamChat/callQuality.js';

test('voice prefers low-latency mono speech processing without requesting a camera', () => {
  assert.deepEqual(captureConstraints('voice'), {
    audio: {
      echoCancellation: true, noiseSuppression: true, autoGainControl: true,
      channelCount: { ideal: 1 }, sampleRate: { ideal: 48000 }, latency: { ideal: 0.02 },
    },
    video: false,
  });
});

test('video capture uses preferences that lower-spec cameras can ignore', () => {
  const profiles = [[2, 1280, 720, 30], [3, 640, 360, 24], [6, 640, 360, 24], [7, 320, 180, 15], [12, 320, 180, 15]];
  for (const [count, width, height, fps] of profiles) {
    const { audio, video } = captureConstraints('video', count);
    assert.deepEqual(audio, captureConstraints('voice').audio);
    assert.deepEqual(video, { width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: fps } });
  }
});

test('slow camera changes coalesce and preserve disabled tracks', async t => {
  const pending = Promise.withResolvers();
  const camera = { enabled: false, applyConstraints: t.mock.fn(() => pending.promise) };
  const mic = { enabled: false, applyConstraints: t.mock.fn() };
  const stream = { getVideoTracks: () => [camera], getAudioTracks: () => [mic] };
  const first = resizeCapture(stream, 7);
  await nextTurn();
  const medium = resizeCapture(stream, 6);
  const last = resizeCapture(stream, 2);
  await nextTurn();
  assert.equal(camera.applyConstraints.mock.callCount(), 1);
  pending.resolve();
  await Promise.all([first, medium, last]);
  await resizeCapture(stream, 1);
  assert.deepEqual(camera.applyConstraints.mock.calls.map(c => c.arguments[0].width.ideal), [320, 1280]);
  assert.equal(mic.applyConstraints.mock.callCount(), 0);
  assert.equal(camera.enabled, false);
  assert.equal(mic.enabled, false);
});

function sender(t, kind) {
  let transactionId = 0;
  return {
    track: { kind, contentHint: '', enabled: false },
    getParameters: () => ({
      transactionId: String(++transactionId),
      encodings: [{ active: false, networkPriority: 'low' }],
    }),
    setParameters: t.mock.fn(async () => {}),
  };
}

test('speech keeps priority as each video sender gets a smaller share of the upload', async t => {
  const audio = sender(t, 'audio');
  const video = sender(t, 'video');
  const pc = { getSenders: () => [audio, video], remoteDescription: null };
  await tunePeer(pc);
  assert.equal(video.setParameters.mock.callCount(), 0);
  pc.remoteDescription = { type: 'answer' };
  for (const count of [2, 6, 12, 12, 2]) await tunePeer(pc, count);
  assert.equal(audio.track.contentHint, 'speech');
  assert.equal(video.track.contentHint, 'motion');
  assert.equal(audio.setParameters.mock.callCount(), 1);
  assert.deepEqual(audio.setParameters.mock.calls[0].arguments[0].encodings, [
    { active: false, networkPriority: 'high', priority: 'high' },
  ]);
  const changes = video.setParameters.mock.calls.map(c => c.arguments[0]);
  assert.deepEqual(changes.map(p => p.transactionId), ['1', '2', '3', '4']);
  const encodings = changes.map(p => p.encodings[0]);
  assert.deepEqual(encodings.map(e => e.maxFramerate), [30, 24, 15, 30]);
  assert.deepEqual(encodings.map(e => e.maxBitrate), [2400000, 480000, 218181, 2400000]);
  assert.ok(encodings.every(e => e.active === false));
  assert.equal(audio.track.enabled, false);
  assert.equal(video.track.enabled, false);
});

test('pending sender updates never race or resume after hangup', async t => {
  const pending = Promise.withResolvers();
  const video = sender(t, 'video');
  video.setParameters = t.mock.fn(() => pending.promise);
  const pc = { getSenders: () => [video] };
  const first = tunePeer(pc, 6);
  await nextTurn();
  const last = tunePeer(pc, 12);
  await nextTurn();
  assert.equal(video.setParameters.mock.callCount(), 1);
  pc.connectionState = 'closed';
  pending.resolve();
  await Promise.all([first, last]);
  assert.equal(video.setParameters.mock.callCount(), 1);
});

test('unsupported camera and sender controls leave other tracks working', async t => {
  const reject = () => { throw new Error('Unsupported'); };
  await resizeCapture({ getVideoTracks: () => [{ applyConstraints: reject }] }, 4);
  await resizeCapture({ getVideoTracks: () => [] }, 4);
  await tunePeer({});
  await tunePeer({ getSenders: reject });
  const video = sender(t, 'video');
  const audio = sender(t, 'audio');
  audio.setParameters = t.mock.fn(async () => reject());
  const receiveOnly = { track: null };
  const unsupported = { track: { kind: 'audio' }, getParameters: reject, setParameters: reject };
  await tunePeer({ getSenders: () => [audio, receiveOnly, unsupported, video] }, 8);
  assert.equal(audio.setParameters.mock.callCount(), 1);
  assert.equal(video.setParameters.mock.callCount(), 1);
});

test('a busy camera retries once and failed profiles stay eligible for a later request', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let busy = true;
  const camera = { enabled: false, applyConstraints: t.mock.fn(async () => {
    if (busy) throw new DOMException('Camera busy', 'NotReadableError');
  }) };
  const stream = { getVideoTracks: () => [camera] };
  const change = resizeCapture(stream, 2);
  await nextTurn();
  assert.equal(camera.applyConstraints.mock.callCount(), 1);
  t.mock.timers.tick(120);
  await change;
  t.mock.timers.tick(10000);
  await nextTurn();
  assert.equal(camera.applyConstraints.mock.callCount(), 2);
  busy = false;
  await resizeCapture(stream, 2);
  await resizeCapture(stream, 2);
  assert.equal(camera.applyConstraints.mock.callCount(), 3);
  assert.equal(camera.enabled, false);
});

test('a superseded camera retry applies only the current tier', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const camera = { applyConstraints: t.mock.fn(async constraints => {
    if (constraints.width.ideal === 1280) throw new DOMException('Busy', 'AbortError');
  }) };
  const stream = { getVideoTracks: () => [camera] };
  const first = resizeCapture(stream, 2);
  await nextTurn();
  const last = resizeCapture(stream, 8);
  t.mock.timers.tick(120);
  await Promise.all([first, last]);
  assert.deepEqual(camera.applyConstraints.mock.calls.map(c => c.arguments[0].width.ideal), [1280, 320]);
});

test('optional detail preference falls back with a fresh transaction and keeps the video budget', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const video = sender(t, 'video');
  const parameters = video.getParameters;
  video.getParameters = () => ({ ...parameters(), degradationPreference: 'balanced' });
  video.setParameters = t.mock.fn(async params => {
    if (params.degradationPreference === 'maintain-resolution')
      throw new DOMException('Unsupported hint', 'NotSupportedError');
  });
  const pc = { getSenders: () => [video] };
  const first = tunePeer(pc, 4);
  await nextTurn();
  t.mock.timers.tick(120);
  await first;
  await tunePeer(pc, 4);
  const calls = video.setParameters.mock.calls.map(c => c.arguments[0]);
  assert.deepEqual(calls.map(p => p.transactionId), ['1', '2']);
  assert.deepEqual(calls.map(p => p.degradationPreference), ['maintain-resolution', 'balanced']);
  assert.ok(calls.every(p => p.encodings[0].maxBitrate === 800000 && p.encodings[0].maxFramerate === 24));
  assert.equal(video.track.enabled, false);
});

test('sender retry stops after hangup and low-frame-rate groups use balanced adaptation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const video = sender(t, 'video');
  const parameters = video.getParameters;
  video.getParameters = () => ({ ...parameters(), degradationPreference: 'maintain-resolution' });
  video.setParameters = t.mock.fn(async () => { throw new DOMException('Expired', 'InvalidStateError'); });
  const pc = { getSenders: () => [video] };
  const update = tunePeer(pc, 12);
  await nextTurn();
  pc.connectionState = 'closed';
  t.mock.timers.tick(120);
  await update;
  assert.equal(video.setParameters.mock.callCount(), 1);
  assert.equal(video.setParameters.mock.calls[0].arguments[0].degradationPreference, 'balanced');
});
