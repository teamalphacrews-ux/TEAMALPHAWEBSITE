import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { resizeCapture } from '../src/admin/components/teamChat/callQuality.js';
import { remoteMedia } from '../src/admin/components/teamChat/callCamera.js';
import { directCall } from '../src/admin/components/teamChat/directCall.js';
import { groupCall } from '../src/admin/components/teamChat/groupCall.js';

function track(kind, facingMode) {
  return {
    kind, enabled: true, readyState: 'live', stops: 0,
    getSettings: () => ({ facingMode }),
    stop() { this.stops++; this.readyState = 'ended'; },
  };
}

function media(...tracks) {
  return {
    getTracks: () => [...tracks],
    getAudioTracks: () => tracks.filter(t => t.kind === 'audio'),
    getVideoTracks: () => tracks.filter(t => t.kind === 'video'),
    removeTrack: value => { tracks = tracks.filter(t => t !== value); },
    addTrack: value => { tracks.push(value); },
  };
}

test('streamless incoming camera and microphone tracks stay with their own participant', t => {
  const old = globalThis.MediaStream;
  globalThis.MediaStream = class { constructor(tracks) { return media(...tracks); } };
  t.after(() => {
    if (old) globalThis.MediaStream = old;
    else delete globalThis.MediaStream;
  });
  for (const videoFirst of [true, false]) {
    const receive = remoteMedia();
    const mic = track('audio');
    const camera = track('video');
    const audio = { track: mic, streams: [media(mic)] };
    const video = { track: camera, streams: [] };
    receive(videoFirst ? video : audio);
    const stream = receive(videoFirst ? audio : video);
    assert.deepEqual(stream.getAudioTracks(), [mic]);
    assert.deepEqual(stream.getVideoTracks(), [camera]);
    assert.equal(receive(video), stream);
  }
});

function fakeCall(t, { group = false, audioOnly = false, incoming = false, devices = 2 } = {}) {
  const mic = track('audio');
  const front = track('video', 'user');
  const back = track('video', 'environment');
  const stream = audioOnly ? media(mic) : media(mic, front);
  const captures = [];
  const signals = [];
  const peers = [];
  const state = {};
  const settings = { capture: async () => media(back) };
  const replace = (key, value) => {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else delete globalThis[key];
    });
  };
  replace('navigator', { mediaDevices: {
    enumerateDevices: async () => Array.from({ length: devices }, () => ({ kind: 'videoinput' })),
    getUserMedia: async constraints => {
      captures.push(constraints);
      return captures.length === 1 ? stream : settings.capture(constraints);
    },
  } });
  class Sender {
    constructor(source) { this.track = source; }
    setStreams(stream) { this.stream = stream; }
    async replaceTrack(source) { this.track = source; }
  }
  replace('RTCRtpSender', Sender);
  replace('RTCPeerConnection', class {
    constructor() { this.iceGatheringState = 'complete'; peers.push(this); }
    addTrack(source) {
      if (source.kind === 'audio') this.sentAudioEnabled = source.enabled;
      else this.sender = new Sender(source);
      return this.sender;
    }
    getTransceivers() { return this.slot ? [this.slot] : []; }
    addTransceiver(kind, { streams, direction }) {
      assert.equal(kind, 'video');
      assert.equal(this.slot, undefined, 'must reuse the offered slot');
      this.sender = new Sender(null);
      this.sender.setStreams(...streams);
      this.slot = { direction, receiver: { track: { kind } }, sender: this.sender };
      return this.slot;
    }
    async setRemoteDescription(value) {
      this.remoteDescription = value;
      if (value.type === 'offer' && audioOnly) {
        this.sender = new Sender(null);
        this.slot = { direction: 'recvonly', receiver: { track: { kind: 'video' } }, sender: this.sender };
      }
    }
    async setLocalDescription(value) { this.localDescription = value; }
    async createOffer() { return { type: 'offer', sdp: 'local offer' }; }
    async createAnswer() { return { type: 'answer', sdp: 'local answer' }; }
    close() { this.closed = true; }
  });
  const roster = [{ key: 'a', sdp: 'remote offer' }, { key: 'z' }];
  const call = (group ? groupCall : directCall)({
    kind: 'video', audioOnly, startMuted: true, room: group ? 'general' : 'dm_demo',
    invitation: incoming ? { id: 'call', kind: 'video' } : undefined,
    update: changes => Object.assign(state, changes),
    request: async (method, path, { data }) => {
      signals.push(data);
      return group ? { id: 'call', self: 'me', peers: roster } :
        { id: 'call', phase: incoming ? 'offered' : 'joining', sdp: incoming ? 'remote offer' : undefined };
    },
  });
  t.after(() => call.end());
  return { call, state, stream, captures, mic, front, back, peers, settings, signals };
}

for (const options of [{}, { incoming: true }, { group: true }]) {
  const label = options.group ? 'group' : options.incoming ? 'direct answer' : 'direct offer';
  test(label + ' joins muted without camera access and can send video later on the negotiated slot', async t => {
    const { call, state, mic, stream, back, peers, captures, signals } = fakeCall(t, { ...options, audioOnly: true });
    assert.equal(captures.length, 0);
    await call.start();
    await nextTurn();
    assert.equal(captures[0].video, false);
    assert.equal(captures.length, 1);
    assert.equal(state.cameraOff, true);
    assert.equal(peers.length, options.group ? 2 : 1);
    if (options.group) assert.ok(signals.find(s => s.action === 'heartbeat' && s.muted && s.cameraOff));
    for (const peer of peers) {
      assert.equal(peer.sentAudioEnabled, false);
      assert.equal(peer.slot.direction, 'sendrecv');
      assert.equal(peer.sender.stream, stream);
      assert.equal(peer.sender.track, null);
    }
    const before = signals.length;
    await call.setCameraOff(false);
    assert.equal(signals.length, before);
    assert.equal(captures[1].audio, false);
    assert.equal(state.cameraOff, false);
    assert.ok(peers.every(p => p.sender.track === back));
    assert.equal(mic.enabled, false);
    assert.equal(stream.getVideoTracks()[0], back);
    call.end();
    assert.equal(mic.stops, 1);
    assert.equal(back.stops, 1);
  });
}

test('flip replaces every group sender with one shared track, never reopens audio and respects camera off mid-switch', async t => {
  const { call, front, back, peers, state, mic, captures, settings } = fakeCall(t, { group: true });
  await call.start();
  await nextTurn();
  assert.ok(state.canFlip);
  const pending = Promise.withResolvers();
  settings.capture = () => pending.promise;
  const flipping = call.flipCamera();
  await call.flipCamera();
  call.setCameraOff(true);
  assert.equal(front.enabled, false);
  pending.resolve(media(back));
  await flipping;
  assert.equal(captures.length, 2);
  assert.equal(captures[1].audio, false);
  assert.equal(captures[1].video.facingMode.exact, 'environment');
  assert.equal(captures[1].video.width.ideal, 640);
  assert.ok(peers.every(p => p.sender.track === back));
  assert.ok(state.cameraOff && !back.enabled && !mic.enabled && state.rear);
  assert.equal(front.stops, 1);
  call.setCameraOff(false);
  assert.equal(back.enabled, true);
  call.end();
  assert.equal(back.stops, 1);
});

test('a denied camera request preserves the microphone and permits retry', async t => {
  const { call, back, mic, settings, state } = fakeCall(t, { audioOnly: true });
  await call.start();
  settings.capture = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
  await call.setCameraOff(false);
  assert.ok(state.cameraError && state.cameraOff && !state.ended);
  assert.equal(mic.stops, 0);
  settings.capture = async () => media(back);
  await call.setCameraOff(false);
  assert.ok(!state.cameraError && !state.cameraOff);
});

test('resizing a group call preserves the selected lens', async () => {
  const back = track('video', 'environment');
  back.getConstraints = () => ({ facingMode: { exact: 'environment' }, width: { ideal: 1280 } });
  let applied;
  back.applyConstraints = async options => { applied = options; };
  await resizeCapture(media(back), 12);
  assert.equal(applied.width.ideal, 320);
  assert.deepEqual(applied.facingMode, { exact: 'environment' });
});

test('a camera-busy phone releases the first lens before retrying once', async t => {
  const { call, front, back, mic, settings, captures, state } = fakeCall(t);
  await call.start();
  settings.capture = async () => {
    if (!front.stops) throw new DOMException('Busy', 'NotReadableError');
    return media(back);
  };
  await call.flipCamera();
  assert.equal(captures.length, 3);
  assert.equal(front.stops, 1);
  assert.ok(state.rear && !state.cameraOff && !state.cameraError);
  assert.equal(mic.stops, 0);
});

test('a rejected group replacement rolls successful senders back and releases the unused camera', async t => {
  const { call, front, back, peers, state, stream } = fakeCall(t, { group: true });
  await call.start();
  await nextTurn();
  peers[1].sender.replaceTrack = async () => { throw new Error('Cannot replace'); };
  await call.flipCamera();
  assert.ok(state.cameraError && !state.ended && !state.cameraBusy);
  assert.equal(back.stops, 1);
  assert.equal(front.stops, 0);
  assert.equal(stream.getVideoTracks()[0], front);
  assert.ok(peers.every(p => p.sender.track === front));
});

test('hangup stops late camera permission results without publishing them', async t => {
  const { call, front, back, settings, state } = fakeCall(t);
  await call.start();
  const pending = Promise.withResolvers();
  settings.capture = () => pending.promise;
  const switching = call.flipCamera();
  call.end();
  pending.resolve(media(back));
  await switching;
  assert.equal(front.stops, 1);
  assert.equal(back.stops, 1);
  assert.equal(state.rear, false);
});

test('hangup stops both tracks even while a sender replacement is pending', async t => {
  const { call, front, back, peers } = fakeCall(t);
  await call.start();
  const pending = Promise.withResolvers();
  peers[0].sender.replaceTrack = () => pending.promise;
  const switching = call.flipCamera();
  await nextTurn();
  assert.equal(back.enabled, false);
  call.end();
  assert.equal(back.stops, 1);
  assert.equal(front.stops, 1);
  pending.resolve();
  await switching;
  assert.equal(back.stops, 1);
});

test('single-camera devices never flip and camera disconnect leaves audio available', async t => {
  const { call, front, captures, mic, state } = fakeCall(t, { devices: 1 });
  await call.start();
  assert.equal(state.canFlip, false);
  await call.flipCamera();
  assert.equal(captures.length, 1);
  front.onended();
  assert.ok(state.cameraOff && state.cameraError && !state.ended);
  assert.equal(mic.stops, 0);
  call.setMuted(false);
  assert.equal(mic.enabled, true);
});
