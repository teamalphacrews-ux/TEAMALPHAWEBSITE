const { randomUUID } = require('node:crypto');
const { currentWorkspace } = require('../saas/tenantContext');
const { failure } = require('../saas/access');
const { participantIceServers, changed, heartbeat, validRevision } = require('./teamChatSignal');
const { createGroupCalls } = require('./teamChatGroupCall');

// Short-lived signaling only. Media flows peer-to-peer or through TURN. Both
// participants must stay on the same API instance during the call.
const active = new Map();
const ringMs = 40000;
const idleMs = 30000;
const setupMs = 60000;
const group = createGroupCalls({ namespace, validateDescription, current, setupMs, idleMs });

function namespace(ctx) {
  const studio = currentWorkspace();
  if (!studio || !ctx.sessionId || !ctx.members.has(ctx.me)) throw failure(403, 'Team chat access required.');
  return studio._id + ':' + (studio.resetRevision || 0) + ':';
}

function participant(session, kind) {
  return { session, key: randomUUID(), revision: 0, muted: false, cameraOff: kind === 'voice' };
}

function retire(call) {
  changed(call.from);
  if (call.to) changed(call.to);
  active.delete(call.space + call.caller);
  active.delete(call.space + call.recipient);
}

function expired(call) {
  const now = Date.now();
  if (call.phase === 'ringing') return now - call.started >= ringMs;
  if (call.phase !== 'active' && now - call.joined >= setupMs) return true;
  if (now - call.joined >= setupMs) {
    // No longer needed for negotiation.
    delete call.offer;
    delete call.answer;
  }
  return now - Math.min(call.callerAt, call.recipientAt) >= idleMs;
}

setInterval(() => {
  for (const call of active.values()) if (expired(call)) retire(call);
  group.sweep();
}, 10000).unref();

function current(space, member, members) {
  const call = active.get(space + member);
  if (!call) return;
  if (expired(call) || !members.has(call.caller) || !members.has(call.recipient)) {
    retire(call);
    return;
  }
  return call;
}

function state(ctx, { alerts = false } = {}) {
  const call = current(namespace(ctx), ctx.me, ctx.members);
  if (!call) return { id: null };
  const caller = call.caller === ctx.me;
  const seat = caller ? call.from : call.to;
  if (seat && seat.session !== ctx.sessionId) return { id: null };
  const peer = ctx.members.get(caller ? call.recipient : call.caller);
  return {
    id: call.id, phase: call.phase, kind: call.kind, incoming: !caller, peer: { id: peer.id, name: peer.name },
    ...(alerts && !caller && call.phase === 'ringing' ? { expiresAt: call.started + ringMs } : {}),
  };
}

async function checkIn(ctx, call, caller, seat, body, onWait) {
  const remote = caller ? call.to : call.from;
  if (call.phase !== 'ringing') {
    if (caller) call.callerAt = Date.now();
    else call.recipientAt = Date.now();
  }
  if (body.since !== undefined) {
    const cameraOff = call.kind === 'voice' || body.cameraOff;
    if (seat.muted !== body.muted || seat.cameraOff !== cameraOff) {
      seat.muted = body.muted;
      seat.cameraOff = cameraOff;
      if (remote) changed(remote);
    }
  }
  // Network details belong exclusively to the two accepted sessions.
  const snapshot = heartbeat(seat, body.since, () => {
    const info = state(ctx);
    if (remote && info.id) {
      info.remoteMuted = remote.muted;
      info.remoteCameraOff = remote.cameraOff;
      const description = caller ? call.answer : call.offer;
      if (description && seat.descriptionRevision > (body.since ?? -1)) info.sdp = description;
    }
    return info;
  }, onWait);
  // A waiting heartbeat is only a wake-up signal and carries no credentials.
  if (!snapshot.id || !remote || !(snapshot.phase === 'joining' || (!caller && snapshot.phase === 'offered')))
    return snapshot;
  const servers = await participantIceServers(seat);
  // A newer call may now occupy this slot with a different membership list.
  if (active.get(call.space + ctx.me) !== call || expired(call)) return { id: null };
  return { ...snapshot, iceServers: servers };
}

const invalid = () => failure(400, 'Check the call details and try again.');
const ended = () => failure(409, 'This call is no longer available.');

function validateDescription(sdp, kind) {
  if (typeof sdp !== 'string' || sdp.length > 32768 || !/^v=0\r?\n/.test(sdp)) throw invalid();
  const types = Array.from(sdp.matchAll(/^m=(\S+)/gm), match => match[1]).sort().join(',');
  if (types !== (kind === 'video' ? 'audio,video' : 'audio')) throw invalid();
}

async function signal(ctx, body, onWait) {
  const space = namespace(ctx);
  if (ctx.frozenMembers?.has(ctx.me)) throw failure(403, 'This account is read-only.');
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid();
  const { action, room, kind, id, sdp } = body;
  let fields = action === 'ring' ? ['action', 'kind', 'room'] :
    action === 'offer' || action === 'answer' ? ['action', 'id', 'sdp'] : ['action', 'id'];
  if (action === 'heartbeat' && Object.hasOwn(body, 'since')) {
    if (!validRevision(body.since) || typeof body.muted !== 'boolean' || typeof body.cameraOff !== 'boolean') throw invalid();
    fields = [...fields, 'since', 'muted', 'cameraOff'];
  }
  if (!fields.every(k => Object.hasOwn(body, k)) || fields.length !== Object.keys(body).length) throw invalid();
  if (action === 'ring') {
    if (!['voice', 'video'].includes(kind) || typeof room !== 'string' || !room.startsWith('dm_')) throw invalid();
    await require('./teamChat').resolveRoom(ctx, room);
    const peer = room.slice(3);
    if (current(space, ctx.me, ctx.members) || current(space, peer, ctx.members) ||
        group.busy(space, ctx.me) || group.busy(space, peer))
      throw failure(409, 'Already in a call. Try again later.');
    if (active.size >= 2000) throw failure(409, 'Calls are busy. Please try again shortly.');
    const next = {
      id: randomUUID(), space, kind, caller: ctx.me, recipient: peer,
      from: participant(ctx.sessionId, kind), phase: 'ringing', started: Date.now(),
    };
    active.set(space + ctx.me, next);
    active.set(space + peer, next);
    return state(ctx);
  }
  const call = current(space, ctx.me, ctx.members);
  if (!call || call.id !== id) {
    if (action === 'heartbeat') return { id: null };
    throw ended();
  }
  const caller = call.caller === ctx.me;
  const seat = caller ? call.from : call.to;
  if (seat && seat.session !== ctx.sessionId) throw ended();
  // While connected, keep checking the same access and subscription gates
  // as new calls. A frozen browser must not keep an active connection alive.
  if (action === 'heartbeat' && seat) return checkIn(ctx, call, caller, seat, body, onWait);
  if (action === 'end') {
    retire(call);
    return { id: null };
  }
  if (action === 'accept' && !caller && call.phase === 'ringing') {
    call.to = participant(ctx.sessionId, call.kind);
    changed(call.from);
    call.phase = 'joining';
    call.callerAt = call.recipientAt = call.joined = Date.now();
  } else if (action === 'offer' && caller && call.phase === 'joining') {
    validateDescription(sdp, call.kind);
    call.offer = sdp;
    call.to.descriptionRevision = changed(call.to);
    call.phase = 'offered';
  } else if (action === 'answer' && !caller && call.phase === 'offered') {
    validateDescription(sdp, call.kind);
    call.answer = sdp;
    call.from.descriptionRevision = changed(call.from);
    call.phase = 'active';
  } else throw ended();
  return state(ctx);
}

module.exports = { state, signal, group };
