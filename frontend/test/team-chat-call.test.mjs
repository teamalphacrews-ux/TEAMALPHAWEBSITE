import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { localDescription } from '../src/admin/components/teamChat/callTransport.js';
import { captureConstraints } from '../src/admin/components/teamChat/callQuality.js';
import { directCall } from '../src/admin/components/teamChat/directCall.js';

function setup(t, { get, request, invitation, kind = 'voice' } = {}) {
  const stop = t.mock.fn();
  const mic = { kind: 'audio', enabled: true, stop };
  const camera = { kind: 'video', enabled: true, stop: t.mock.fn() };
  const stream = {
    getTracks: () => kind === 'video' ? [mic, camera] : [mic],
    getAudioTracks: () => [mic],
    getVideoTracks: () => kind === 'video' ? [camera] : [],
  };
  const acquire = t.mock.fn(get || (() => Promise.resolve(stream)));
  const events = [];
  const send = t.mock.fn(request || (async () => ({ id: 'call' })));
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value: { mediaDevices: { getUserMedia: acquire } }, configurable: true,
  });
  const call = directCall({ room: 'dm_demo', kind, invitation, request: send, update: event => events.push(event) });
  t.after(() => {
    call.end();
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  });
  return { call, events, acquire, stream, stop, send, mic, camera };
}

test('opening the dialog acquires no media, and denial never rings another user', async t => {
  const { call, events, acquire, send } = setup(t, { get: async () => { throw new Error('Denied'); } });
  assert.equal(acquire.mock.callCount(), 0);
  await call.start();
  assert.deepEqual(acquire.mock.calls[0].arguments[0], captureConstraints('voice', 2));
  assert.equal(send.mock.callCount(), 0);
  assert.match(events.at(-1).ended, /microphone/);
});

test('closing while waiting for camera permission stops late tracks before sending any signal', async t => {
  const { promise, resolve } = Promise.withResolvers();
  const { call, acquire, stream, stop, send } = setup(t, { kind: 'video', get: () => promise });
  const started = call.start();
  assert.deepEqual(acquire.mock.calls[0].arguments[0], captureConstraints('video', 2));
  call.end();
  resolve(stream);
  await started;
  assert.equal(stop.mock.callCount(), 1);
  assert.equal(send.mock.callCount(), 0);
});

test('cancellation retires a late invitation and cleans up each track once', async t => {
  const { promise, resolve } = Promise.withResolvers();
  const { call, stop, send } = setup(t, { request: () => promise });
  const started = call.start();
  await nextTurn();
  call.end();
  resolve({ id: 'late' });
  await started;
  call.end();
  assert.equal(stop.mock.callCount(), 1);
  assert.deepEqual(send.mock.calls.map(c => c.arguments[2].data.action), ['ring', 'end']);
  assert.equal(send.mock.calls[1].arguments[2].data.id, 'late');
});

test('loss of workspace write permission ends local capture at the next heartbeat', async t => {
  const { call, events, stop, send } = setup(t, {
    request: async (method, path, { data }) => {
      if (data.action === 'heartbeat') throw Object.assign(new Error(), { response: { data: { error: 'Frozen' } } });
      return { id: 'call' };
    },
  });
  await call.start();
  assert.equal(stop.mock.callCount(), 1);
  assert.equal(events.at(-1).ended, 'Frozen');
  assert.deepEqual(send.mock.calls.map(c => c.arguments[2].data.action), ['ring', 'heartbeat', 'end']);
});

function mockPeers(t) {
  const original = globalThis.RTCPeerConnection;
  const peers = [];
  globalThis.RTCPeerConnection = class {
    constructor(config) {
      this.config = config;
      this.iceGatheringState = 'complete';
      this.senders = [];
      peers.push(this);
    }
    addTrack(track) {
      this.senders.push({ track, getParameters: () => ({ encodings: [{}] }), setParameters: t.mock.fn() });
    }
    getSenders() { return this.senders; }
    async createOffer() { return { type: 'offer', sdp: 'local offer' }; }
    async createAnswer() { return { type: 'answer', sdp: 'local answer' }; }
    async setLocalDescription(value) { this.localDescription = value; }
    async setRemoteDescription(value) { this.remoteDescription = value; }
    transition(state) { this.connectionState = state; this.onconnectionstatechange(); }
    close() { this.closed = true; }
  };
  t.after(() => {
    if (original === undefined) delete globalThis.RTCPeerConnection;
    else globalThis.RTCPeerConnection = original;
  });
  return peers;
}

test('wake hints resume setup immediately and refreshed media state never repeats negotiation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const peers = mockPeers(t);
  const iceServers = [{ urls: ['stun:example.test:3478'] }];
  const pending = Promise.withResolvers();
  const responses = [
    { id: 'call', phase: 'ringing', revision: 0 },
    { wake: true },
    { id: 'call', phase: 'joining', revision: 1, iceServers },
    { id: 'call', phase: 'active', revision: 2, sdp: 'remote answer' },
    pending.promise,
    { id: 'call', phase: 'active', revision: 3, remoteMuted: true, remoteCameraOff: true },
  ];
  const { call, events, send, mic, camera } = setup(t, {
    kind: 'video',
    request: async (method, path, { data }) => data.action === 'heartbeat' ? responses.shift() : { id: 'call' },
  });
  await call.start();
  assert.equal(peers.length, 0);
  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(0);
    await nextTurn();
  }
  assert.equal(peers.length, 1);
  const [pc] = peers;
  assert.deepEqual(pc.config.iceServers, iceServers);
  assert.deepEqual(pc.remoteDescription, { type: 'answer', sdp: 'remote answer' });
  assert.equal(pc.senders[0].setParameters.mock.callCount(), 1);
  assert.equal(pc.senders[1].setParameters.mock.callCount(), 1);
  pc.transition('connected');
  const wait = send.mock.calls.at(-1).arguments[2];
  assert.equal(wait.data.since, 2);
  call.setMuted(true);
  call.setCameraOff(true);
  assert.ok(!mic.enabled && !camera.enabled && wait.signal.aborted);
  t.mock.timers.tick(0);
  await nextTurn();
  assert.deepEqual(send.mock.calls.at(-1).arguments[2].data,
    { action: 'heartbeat', id: 'call', since: 2, muted: true, cameraOff: true });
  assert.ok(events.at(-1).remoteMuted && events.at(-1).remoteCameraOff);
  pending.resolve({ id: null });
  await nextTurn();
  assert.ok(!pc.closed);
  assert.equal(send.mock.calls.filter(c => c.arguments[2].data.action === 'offer').length, 1);
});

test('a brief peer and signaling interruption keeps the same muted tracks and call timer', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const peers = mockPeers(t);
  const invitation = { id: 'call', kind: 'video' };
  let beat = 0;
  const { call, events, send, mic, camera, acquire, stop } = setup(t, {
    invitation, kind: 'video',
    request: async (method, path, { data }) => {
      if (data.action !== 'heartbeat') return invitation;
      beat++;
      if (beat === 1) return { ...invitation, phase: 'offered', sdp: 'remote offer' };
      if (beat === 2) throw Object.assign(new Error('Unavailable'), { response: { status: 503 } });
      return { ...invitation, phase: 'active' };
    },
  });
  await call.start();
  const [pc] = peers;
  assert.equal(pc.localDescription.sdp, 'local answer');
  assert.equal(pc.remoteDescription.sdp, 'remote offer');
  await nextTurn();
  assert.equal(pc.senders[0].setParameters.mock.callCount(), 1);
  pc.transition('connected');
  call.setMuted(true);
  call.setCameraOff(true);
  pc.transition('disconnected');
  assert.equal(events.at(-1).status, 'Reconnecting…');
  t.mock.timers.tick(400);
  await nextTurn();
  pc.transition('connected');
  assert.equal(events.at(-1).status, 'Reconnecting…');
  t.mock.timers.tick(1000);
  await nextTurn();
  assert.ok(events.some(e => e.status === 'Connected' && e.connectedBefore));
  assert.equal(events.filter(e => e.status).at(-1).status, 'Connected');
  assert.ok(!mic.enabled && !camera.enabled);
  assert.equal(acquire.mock.callCount(), 1);
  assert.equal(send.mock.calls.filter(c => c.arguments[2].data.action === 'answer').length, 1);
  assert.equal(stop.mock.callCount(), 0);
  pc.transition('disconnected');
  t.mock.timers.tick(10000);
  await nextTurn();
  assert.ok(pc.closed && events.at(-1).ended);
  assert.equal(stop.mock.callCount(), 1);
});

test('a stalled heartbeat stops direct capture before server session expiry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const idle = Promise.withResolvers();
  const { call, events, send, stop } = setup(t, {
    request: async (method, path, { data }) => data.action === 'heartbeat' ? idle.promise : { id: 'call' },
  });
  const start = call.start();
  await nextTurn();
  t.mock.timers.tick(24000);
  assert.equal(stop.mock.callCount(), 1);
  assert.ok(events.at(-1).ended);
  assert.ok(send.mock.calls[1].arguments[2].signal.aborted);
  idle.resolve({ id: 'call', phase: 'joining' });
  await start;
  assert.equal(send.mock.calls.at(-1).arguments[2].data.action, 'end');
});

test('a configured relay can finish ICE after five seconds, with a bounded wait and abort cleanup', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const abort = new AbortController();
  const pc = Object.assign(new EventTarget(), {
    iceGatheringState: 'gathering',
    localDescription: { sdp: 'initial' },
    getConfiguration: () => ({ iceServers: [{ urls: ['turns:relay.example.test:5349'] }] }),
  });
  const delayed = localDescription(pc, abort.signal);
  t.mock.timers.tick(6000);
  pc.localDescription.sdp = 'with relay';
  pc.iceGatheringState = 'complete';
  pc.dispatchEvent(new Event('icegatheringstatechange'));
  assert.equal(await delayed, 'with relay');
  pc.iceGatheringState = 'gathering';
  const bounded = localDescription(pc, abort.signal);
  t.mock.timers.tick(8000);
  assert.equal(await bounded, 'with relay');
  const cancelled = localDescription(pc, abort.signal);
  abort.abort();
  await assert.rejects(cancelled, /Call ended/);
});
