import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { groupCall } from '../src/admin/components/teamChat/groupCall.js';

const room = 'general';
const active = { id: 'call', self: 'my-seat', kind: 'video', peers: [] };
const invitation = { id: active.id, kind: active.kind };

function setup(t, { get, request, invitation, audioOnly = false } = {}) {
  const track = kind => ({ kind, enabled: true, stop: t.mock.fn() });
  const mic = track('audio');
  const camera = track('video');
  const stream = {
    getTracks: () => audioOnly ? [mic] : [mic, camera],
    getAudioTracks: () => [mic],
    getVideoTracks: () => audioOnly ? [] : [camera],
  };
  const acquire = t.mock.fn(get || (async () => stream));
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value: { mediaDevices: { getUserMedia: acquire } }, configurable: true,
  });
  const signals = [];
  const events = [];
  const call = groupCall({
    room, kind: active.kind, invitation, audioOnly, update: event => events.push(event),
    request: async (method, path, { data }) => {
      assert.equal(method, 'post');
      assert.equal(path, '/group-calls');
      signals.push(data);
      return request ? request(data) : active;
    },
  });
  t.after(() => {
    call.end();
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  });
  return { call, events, acquire, signals, mic, camera, stream };
}

test('a group call requires explicit permission before creating a room session', async t => {
  const { call, events, acquire, signals } = setup(t, { get: async () => { throw new Error('Denied'); } });
  assert.equal(acquire.mock.callCount(), 0);
  await call.start();
  assert.equal(acquire.mock.callCount(), 1);
  assert.equal(signals.length, 0);
  assert.match(events.at(-1).ended, /camera|microphone/i);
});

test('leaving during the permission prompt stops late media without joining', async t => {
  const { promise, resolve } = Promise.withResolvers();
  const { call, acquire, mic, camera, stream, signals } = setup(t, { invitation, get: () => promise });
  const starting = call.start();
  call.start();
  assert.equal(acquire.mock.callCount(), 1);
  call.end();
  resolve(stream);
  await starting;
  assert.equal(mic.stop.mock.callCount(), 1);
  assert.equal(camera.stop.mock.callCount(), 1);
  assert.deepEqual(signals, []);
});

test('a late start response releases only this participant and does not begin polling', async t => {
  const { promise, resolve } = Promise.withResolvers();
  const { call, mic, camera, signals } = setup(t, { request: () => promise });
  const starting = call.start();
  await nextTurn();
  call.end();
  resolve(active);
  await starting;
  call.end();
  assert.deepEqual(signals, [
    { action: 'start', room, kind: 'video' },
    { action: 'leave', room, id: active.id, self: active.self },
  ]);
  assert.equal(mic.stop.mock.callCount(), 1);
  assert.equal(camera.stop.mock.callCount(), 1);
});

test('revoked group access stops both local tracks on heartbeat', async t => {
  const { call, events, mic, camera, signals } = setup(t, { request: ({ action }) => {
    if (action === 'heartbeat') {
      throw Object.assign(new Error(), { response: { status: 403, data: { error: 'Access revoked' } } });
    }
    return active;
  } });
  await call.start();
  await nextTurn();
  assert.equal(signals[1].action, 'heartbeat');
  assert.equal(mic.stop.mock.callCount(), 1);
  assert.equal(camera.stop.mock.callCount(), 1);
  assert.equal(events.at(-1).ended, 'Access revoked');
});

test('a stale session stops capture without releasing a replacement seat', async t => {
  const { call, events, mic, camera, signals } = setup(t, {
    request: ({ action }) => action === 'heartbeat' ? { ...active, self: 'replacement' } : active,
  });
  await call.start();
  await nextTurn();
  call.end();
  assert.deepEqual(signals.map(data => data.action), ['start', 'heartbeat']);
  assert.equal(mic.stop.mock.callCount(), 1);
  assert.equal(camera.stop.mock.callCount(), 1);
  assert.ok(events.at(-1).ended);
});

test('microphone and camera can be disabled and enabled independently', async t => {
  const { call, mic, camera } = setup(t);
  await call.start();
  call.setMuted(true);
  assert.equal(mic.enabled, false);
  assert.equal(camera.enabled, true);
  call.setCameraOff(true);
  call.setMuted(false);
  assert.equal(mic.enabled, true);
  assert.equal(camera.enabled, false);
  call.setCameraOff(false);
  assert.equal(camera.enabled, true);
});

test('joining a video call with audio only never requests the camera', async t => {
  const { call, acquire, signals } = setup(t, { invitation, audioOnly: true });
  await call.start();
  await nextTurn();
  assert.equal(acquire.mock.calls[0].arguments[0].video, false);
  assert.deepEqual(signals[0], { action: 'join', room, id: active.id });
  assert.deepEqual(signals[1], { action: 'heartbeat', room, id: active.id, self: active.self, muted: false, cameraOff: true });
});

test('each pair negotiates once and one departure preserves the other connection', async t => {
  const original = globalThis.RTCPeerConnection;
  const pcs = [];
  const iceServers = [{ urls: ['stun:example.test:3478'] }];
  globalThis.RTCPeerConnection = class {
    constructor(config) {
      this.config = config;
      this.iceGatheringState = 'complete';
      this.tracks = [];
      pcs.push(this);
    }
    addTrack(track) { this.tracks.push(track); }
    async createOffer() { return { sdp: 'my offer' }; }
    async createAnswer() { return { sdp: 'my answer' }; }
    async setLocalDescription(value) { this.localDescription = value; }
    async setRemoteDescription(value) { this.remoteDescription = value; }
    close() { this.closed = true; }
  };
  t.after(() => {
    if (original === undefined) delete globalThis.RTCPeerConnection;
    else globalThis.RTCPeerConnection = original;
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const high = { key: 'z', id: 'owner' };
  const low = { key: 'a', id: 'teammate', sdp: 'their offer' };
  let peers = [high, low];
  const { call, signals, mic, camera } = setup(t, { request: ({ action }) => {
    if (action === 'start') return { ...active, iceServers };
    if (action === 'heartbeat') return { ...active, peers };
    return { ok: true };
  } });
  await call.start();
  await nextTurn();
  assert.equal(pcs.length, 2);
  for (const pc of pcs) {
    assert.deepEqual(pc.config.iceServers, iceServers);
    assert.deepEqual(pc.tracks, [mic, camera]);
  }
  assert.deepEqual(pcs[1].remoteDescription, { type: 'offer', sdp: 'their offer' });
  peers = [{ ...high, sdp: 'their answer' }, low];
  t.mock.timers.tick(1000);
  await nextTurn();
  assert.deepEqual(pcs[0].remoteDescription, { type: 'answer', sdp: 'their answer' });
  peers = [high];
  t.mock.timers.tick(1000);
  await nextTurn();
  assert.ok(pcs[1].closed && !pcs[0].closed);
  assert.equal(mic.stop.mock.callCount(), 0);
  assert.deepEqual(signals.filter(s => s.to).map(s => [s.to, s.sdp]).sort(),
    [['a', 'my answer'], ['z', 'my offer']]);
  call.end();
  assert.ok(pcs.every(pc => pc.closed));
});

test('a brief heartbeat outage retries with the same session and preserves microphone state', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let heartbeats = 0;
  const { call, signals, mic, events } = setup(t, { request: data => {
    if (data.action === 'heartbeat' && ++heartbeats === 1) throw Object.assign(new Error(), { response: { status: 503 } });
    return active;
  } });
  await call.start();
  assert.equal(events.at(-1).status, 'Reconnecting…');
  call.setMuted(true);
  t.mock.timers.tick(1000);
  await nextTurn();
  assert.equal(heartbeats, 2);
  assert.equal(signals.at(-1).self, active.self);
  assert.equal(signals.at(-1).muted, true);
  assert.equal(mic.stop.mock.callCount(), 0);
  assert.equal(events.at(-1).status, 'Waiting for teammates…');
});

test('a sustained outage releases media and stops retrying', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { call, mic, signals } = setup(t, { request: data => {
    if (data.action === 'heartbeat') throw new Error('Offline');
    return active;
  } });
  await call.start();
  for (const delay of [1000, 2000, 4000, 30000]) {
    t.mock.timers.tick(delay);
    await nextTurn();
  }
  assert.equal(mic.stop.mock.callCount(), 1);
  assert.equal(signals.filter(s => s.action === 'heartbeat').length, 4);
  assert.equal(signals.at(-1).action, 'leave');
});

test('reconnecting replaces the failed seat without repeating capture, unmuting or accepting stale polls', async t => {
  const old = Promise.withResolvers();
  const { call, signals, acquire, mic, camera, events } = setup(t, { request: data => {
    if (data.action === 'heartbeat' && data.self === active.self) return old.promise;
    return data.action === 'start' ? active : { ...active, self: 'fresh' };
  } });
  const starting = call.start();
  await nextTurn();
  call.setMuted(true);
  call.setCameraOff(true);
  await call.rejoin();
  old.resolve(active);
  await starting;
  assert.equal(acquire.mock.callCount(), 1);
  assert.ok(!mic.enabled && !camera.enabled);
  assert.equal(events.at(-1).status, 'Waiting for teammates…');
  assert.deepEqual(signals.map(s => s.action), ['start', 'heartbeat', 'leave', 'join', 'heartbeat']);
  assert.deepEqual(signals.at(-1), { action: 'heartbeat', room, id: active.id, self: 'fresh', muted: true, cameraOff: true });
  call.end();
  assert.equal(signals.at(-1).self, 'fresh');
});

test('the shared camera adapts once per size change without reopening capture or unmuting', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let peers = [];
  const { call, camera, mic, acquire, events } = setup(t, { request: () => ({ ...active, peers }) });
  camera.applyConstraints = t.mock.fn(async () => {});
  await call.start();
  call.setMuted(true);
  const poll = async ms => { t.mock.timers.tick(ms); await nextTurn(); };
  peers = Array.from({ length: 11 }, (_, i) => ({ key: 'a' + i, id: String(i) }));
  await poll(2200);
  assert.equal(events.at(-1).peers.length, 11);
  assert.equal(camera.applyConstraints.mock.calls[0].arguments[0].width.ideal, 320);
  await poll(900);
  assert.equal(camera.applyConstraints.mock.callCount(), 1);
  peers = peers.slice(0, 5);
  await poll(900);
  assert.equal(camera.applyConstraints.mock.calls[1].arguments[0].width.ideal, 640);
  assert.equal(acquire.mock.callCount(), 1);
  assert.equal(mic.enabled, false);
});

test('joining a large call starts at lower resolution and unsupported resizing does not end audio', async t => {
  const { call, camera, mic, acquire, events } = setup(t, { invitation: { ...invitation, count: 11 } });
  camera.applyConstraints = t.mock.fn(async () => { throw new Error('Unsupported'); });
  await call.start();
  assert.equal(acquire.mock.calls[0].arguments[0].video.width.ideal, 320);
  assert.equal(camera.applyConstraints.mock.callCount(), 1);
  assert.equal(events.at(-1).status, 'Waiting for teammates…');
  assert.equal(mic.stop.mock.callCount(), 0);
});

test('when the last place fills during permission approval both capture tracks stop', async t => {
  const error = 'This call is full. Try again when a place opens up.';
  const { call, mic, camera, signals, events } = setup(t, {
    invitation: { ...invitation, count: 11 },
    request: () => { throw Object.assign(new Error(), { response: { status: 409, data: { error } } }); },
  });
  await call.start();
  assert.equal(events.at(-1).ended, error);
  assert.equal(mic.stop.mock.callCount(), 1);
  assert.equal(camera.stop.mock.callCount(), 1);
  assert.deepEqual(signals.map(s => s.action), ['join']);
});

test('a fast answer arriving before the offer response connects immediately and survives a lost acknowledgment', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const original = globalThis.RTCPeerConnection;
  let pc;
  const sender = {
    track: { kind: 'video' }, getParameters: () => ({ encodings: [{}] }), setParameters: t.mock.fn(),
  };
  globalThis.RTCPeerConnection = class {
    constructor() { pc = this; this.iceGatheringState = 'complete'; }
    addTrack() {}
    getSenders() { return [sender]; }
    async createOffer() { return { type: 'offer', sdp: 'my offer' }; }
    async setLocalDescription(value) { this.localDescription = value; }
    async setRemoteDescription(value) { this.remoteDescription = value; }
    close() { this.closed = true; }
  };
  t.after(() => {
    if (original === undefined) delete globalThis.RTCPeerConnection;
    else globalThis.RTCPeerConnection = original;
  });
  const offer = Promise.withResolvers();
  const high = { key: 'z', id: 'owner' };
  const replies = [
    { ...active, revision: 0, peers: [high] },
    { wake: true },
    { ...active, revision: 1, peers: [{ ...high, sdp: 'remote answer' }] },
    { ...active, revision: 2, peers: [high, { key: 'a', id: 'other' }] },
  ];
  const { call, signals } = setup(t, { request: ({ action }) => {
    if (action === 'heartbeat') return replies.shift();
    if (action === 'offer') return offer.promise;
    return active;
  } });
  await call.start();
  await nextTurn();
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(0);
    await nextTurn();
  }
  assert.equal(pc.remoteDescription.sdp, 'remote answer');
  assert.equal(sender.setParameters.mock.callCount(), 1);
  offer.reject(new Error('Response lost'));
  await nextTurn();
  assert.ok(!pc.closed);
  t.mock.timers.tick(0);
  await nextTurn();
  assert.deepEqual(signals.filter(s => s.action === 'heartbeat').map(s => s.since), [undefined, 0, 0, 1]);
  assert.equal(signals.filter(s => s.action === 'offer').length, 1);
  assert.equal(sender.setParameters.mock.callCount(), 2);
});
