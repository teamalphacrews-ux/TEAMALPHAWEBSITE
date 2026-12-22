const { randomUUID } = require('node:crypto');
const { participantIceServers, changed, heartbeat, validRevision } = require('./teamChatSignal');
const { failure } = require('../saas/access');
const { resolveRoom } = require('./teamChat');

// Full mesh: each participant connects to every other participant.
// Only short-lived, session-bound signaling is held here, never media.
const limit = 12; // Includes the participant who starts the call.
const invalid = () => failure(400, 'Check the group call details and try again.');
const ended = () => failure(409, 'This call or participant is no longer available.');
const fields = {
  start: ['room', 'kind'],
  join: ['room', 'id'],
  leave: ['room', 'id', 'self'],
  heartbeat: ['room', 'id', 'self', 'muted', 'cameraOff'],
  offer: ['room', 'id', 'self', 'to', 'sdp'],
  answer: ['room', 'id', 'self', 'to', 'sdp'],
};

function validate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      typeof body.action !== 'string' || !Object.hasOwn(fields, body.action)) throw invalid();
  let names = fields[body.action];
  if (body.action === 'heartbeat' && Object.hasOwn(body, 'since')) {
    if (!validRevision(body.since)) throw invalid();
    names = [...names, 'since'];
  }
  if (Object.keys(body).length !== names.length + 1 || !Object.hasOwn(body, 'action')) throw invalid();
  for (const name of names) {
    if (!Object.hasOwn(body, name)) throw invalid();
    if (name === 'since') continue;
    if (name === 'muted' || name === 'cameraOff') {
      if (typeof body[name] !== 'boolean') throw invalid();
    } else if (typeof body[name] !== 'string' || !body[name] || (name !== 'sdp' && body[name].length > 80)) throw invalid();
  }
  if (body.room.startsWith('dm_') || (body.action === 'start' && !['voice', 'video'].includes(body.kind))) throw invalid();
}

// Participant keys are fixed-length UUIDs. A rejoin gets a new key, so
// delayed descriptions and leave requests cannot affect the new connection.
const pairKey = (a, b) => a < b ? a + b : b + a;

function createGroupCalls({ namespace, validateDescription, current, setupMs, idleMs }) {
  const rooms = new Map();
  const occupied = new Map();
  const pendingEntries = new Set();

  function notifyOthers(call, self) {
    for (const peer of call.peers.values()) if (peer.key !== self) changed(peer);
  }

  function remove(call, peer) {
    changed(peer);
    occupied.delete(call.space + peer.id);
    call.peers.delete(peer.key);
    notifyOthers(call, peer.key);
    for (const key of call.peers.keys()) call.links.delete(pairKey(key, peer.key));
    if (!call.peers.size) rooms.delete(call.space + call.room);
  }

  // Called after a channel membership change commits. Even a lookup that
  // began before removal must not be able to reserve a new seat afterwards.
  function removeMembers(ctx, room, removedIds) {
    const key = namespace(ctx) + room;
    const removed = new Set(removedIds);
    for (const entry of pendingEntries) {
      if (entry.key === key && removed.has(entry.id)) entry.revoked = true;
    }
    const call = rooms.get(key);
    if (!call) return;
    for (const peer of call.peers.values()) {
      if (removed.has(peer.id)) remove(call, peer);
    }
  }

  function prune(call, ctx) {
    if (!call) return;
    const now = Date.now();
    for (const peer of call.peers.values()) {
      const member = ctx?.members.get(peer.id);
      if (now - peer.at >= idleMs || ctx?.frozenMembers?.has(peer.id) ||
          (ctx && (!member || (call.project && !member.canProject)))) remove(call, peer);
    }
    for (const link of call.links.values()) {
      if (now >= link.expires) {
        delete link.offer;
        delete link.answer;
      }
    }
    return call.peers.size ? call : undefined;
  }

  function sweep() {
    for (const call of rooms.values()) prune(call);
  }

  function busy(space, id) {
    prune(occupied.get(space + id));
    return occupied.has(space + id);
  }

  function projectRooms(ctx) {
    const keys = new Set();
    if (!ctx.canProject) return keys;
    const space = namespace(ctx);
    for (const id of ctx.members.keys()) {
      const call = occupied.get(space + id);
      if (call?.project && !keys.has(call.room) && prune(call, ctx)) keys.add(call.room);
    }
    return keys;
  }

  // Directory metadata is added only to rooms returned by the authorized room list.
  function state(ctx, room, { alerts = false } = {}) {
    if (room.startsWith('project_') && !ctx.canProject) return;
    const call = prune(rooms.get(namespace(ctx) + room), ctx);
    if (call) return {
      id: call.id, kind: call.kind, count: call.peers.size, limit,
      ...(alerts ? { startedAt: call.startedAt, joined: occupied.get(call.space + ctx.me) === call } : {}),
    };
  }

  function roster(ctx, call, self, since = Infinity) {
    const peers = [];
    for (const peer of call.peers.values()) {
      if (self === peer.key) continue;
      const { key, id, muted, cameraOff } = peer;
      // A new member may have joined while this request waited for TURN.
      // A fresh heartbeat will resolve them against the updated directory.
      const member = ctx.members.get(id);
      if (!member || ctx.frozenMembers?.has(id) || (call.project && !member.canProject)) continue;
      const info = { key, id, name: member.name, muted, cameraOff };
      // Only the intended recipient's calling session can retrieve SDP.
      const link = call.links.get(pairKey(self, key));
      const description = link && (self < key ? link.answer : link.offer);
      if (description && link.revision > since) info.sdp = description;
      peers.push(info);
    }
    return { id: call.id, kind: call.kind, self, peers };
  }

  async function signal(ctx, body, onWait) {
    const space = namespace(ctx);
    if (ctx.frozenMembers?.has(ctx.me)) throw failure(403, 'This account is read-only.');
    validate(body);
    const { action, room, kind, id, self, to, sdp } = body;
    const entering = action === 'start' || action === 'join';
    const entry = entering && { key: space + room, id: ctx.me };
    if (entry) pendingEntries.add(entry);
    try {
      await resolveRoom(ctx, room);
    } finally {
      if (entry) pendingEntries.delete(entry);
    }
    if (entry?.revoked) throw ended();

    // After authorization, check occupancy and reserve the slot synchronously
    // with respect to concurrent joins, departures and direct calls.
    let call = prune(rooms.get(space + room), ctx);
    if (action !== 'start' && call?.id !== id) throw ended();
    if (entering) {
      if (action === 'start' && call) throw failure(409, 'A call has started in this conversation. Join it instead.');
      if (current(space, ctx.me, ctx.members) || busy(space, ctx.me)) throw failure(409, 'You’re already in a call.');
      if (call?.peers.size >= limit) throw failure(409, 'This call is full. Try again when a place opens up.');
      if (occupied.size >= 2000) throw failure(409, 'Calls are busy. Please try again shortly.');
      if (!call) {
        call = { id: randomUUID(), room, space, kind, startedAt: Date.now(),
          project: room.startsWith('project_'), peers: new Map(), links: new Map() };
        rooms.set(space + room, call);
      }
      const key = randomUUID();
      notifyOthers(call, key);
      call.peers.set(key, { key, revision: 0, id: ctx.me, session: ctx.sessionId, at: Date.now(), muted: false, cameraOff: call.kind === 'voice' });
      occupied.set(space + ctx.me, call);
      const peer = call.peers.get(key);
      try {
        const servers = await participantIceServers(peer);
        if (call.peers.get(key) !== peer || occupied.get(space + ctx.me) !== call) throw ended();
        return { ...roster(ctx, call, key), iceServers: servers };
      } catch (error) {
        if (call.peers.get(key) === peer) remove(call, peer);
        throw error;
      }
    }

    const peer = call.peers.get(self);
    if (!peer || peer.id !== ctx.me || peer.session !== ctx.sessionId) throw ended();
    if (action === 'leave') {
      remove(call, peer);
      return { ok: true };
    }
    if (action === 'heartbeat') {
      peer.at = Date.now();
      const cameraOff = call.kind === 'voice' || body.cameraOff;
      if (peer.muted !== body.muted || peer.cameraOff !== cameraOff) {
        peer.muted = body.muted;
        peer.cameraOff = cameraOff;
        notifyOthers(call, self);
      }
      return heartbeat(peer, body.since, () => roster(ctx, call, self, body.since ?? -1), onWait);
    }

    const recipient = call.peers.get(to);
    if (self === to || !recipient) throw ended();
    validateDescription(sdp, call.kind);
    // One negotiation per pair. A stable ordering avoids simultaneous offers.
    const pair = pairKey(self, to);
    const link = call.links.get(pair);
    if (action === 'offer' && self < to && !link) {
      call.links.set(pair, { offer: sdp, revision: changed(recipient), expires: Date.now() + setupMs });
    } else if (action === 'answer' && self > to && link?.offer && !link.answer) {
      // An answer confirms receipt of the offer. Stop sending it on each poll.
      delete link.offer;
      link.answer = sdp;
      link.revision = changed(recipient);
    } else throw ended();
    return { ok: true };
  }

  return { limit, signal, state, projectRooms, busy, sweep, removeMembers };
}

module.exports = { createGroupCalls };
