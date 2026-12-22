import { cameraProfile, captureConstraints, resizeCapture, tunePeer } from './callQuality.js';
import { callCamera, remoteMedia } from './callCamera.js';
import { createPeer, localDescription, watchCall } from './callTransport.js';
import { captureSpeech, releaseSpeech, setSpeechMuted } from './speechCapture.js';

export const isLargeCall = count => count > 6;

// A call owns one local capture stream. Each remote participant gets a separate
// connection; a participant key changes on rejoin, even on the same device.
export function groupCall({ room, kind, invitation, audioOnly = false, startMuted = false, request, update }) {
  const abort = new AbortController();
  const links = new Map();
  let local, id, self, watch;
  let iceServers = [];
  let started = false;
  let rejoining = false;
  let retrying = false;
  let muted = startMuted;
  let camera;
  let cameraOff = kind !== 'video' || audioOnly;
  let connectedBefore = false;
  let count = (invitation?.count ?? 0) + 1;

  const send = (data, signal) => request('post', '/group-calls', { data: { ...data, room }, signal });
  const leave = () => send({ action: 'leave', id, self }).catch(() => {});

  function dispose(link) {
    clearTimeout(link.deadline);
    link.abort.abort();
    link.pc?.close();
    link.pc = null;
    link.stream = null;
  }

  function resetLinks() {
    watch?.stop();
    for (const link of links.values()) dispose(link);
    links.clear();
    retrying = false;
  }

  function end(ended, notify = true) {
    if (abort.signal.aborted) return;
    abort.abort();
    resetLinks();
    releaseSpeech(local);
    if (notify && self) leave();
    if (ended) update({ ended, local: null, peers: [] });
  }

  function publish() {
    if (abort.signal.aborted) return;
    const peers = Array.from(links.values(), ({ member, stream, status }) => ({ ...member, stream, status }));
    const connected = peers.some(p => p.status === 'Connected');
    if (connected) connectedBefore = true;
    const status = retrying ? 'Reconnecting…' : !peers.length ? 'Waiting for teammates…' : connected ? 'Connected' :
      peers.every(p => p.status === 'Disconnected') ? 'Unable to connect. Try a meeting link.' : 'Connecting…';
    update({ peers, status, connectedBefore });
  }

  function failed(link) {
    if (link.abort.signal.aborted) return;
    dispose(link);
    link.status = 'Disconnected';
    publish();
  }

  function connect(link) {
    const pc = createPeer(iceServers);
    link.pc = pc;
    const receive = remoteMedia();
    pc.ontrack = event => {
      if (link.abort.signal.aborted) return;
      link.stream = receive(event);
      publish();
    };
    pc.onconnectionstatechange = () => {
      if (link.abort.signal.aborted) return;
      if (pc.connectionState === 'connected') {
        clearTimeout(link.deadline);
        link.status = 'Connected';
        publish();
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        failed(link);
      } else if (pc.connectionState === 'disconnected') {
        clearTimeout(link.deadline);
        link.deadline = setTimeout(() => failed(link), 10000);
        link.status = 'Reconnecting…';
        publish();
      }
    };
    for (const track of local.getAudioTracks()) pc.addTrack(track, local);
    return pc;
  }

  // The lower key always offers. A slow ICE gather for a new teammate
  // must never block heartbeats or media for the rest of the group.
  async function negotiate(link, sdp) {
    const { signal } = link.abort;
    const to = link.member.key;
    const offers = self < to;
    if (signal.aborted || (!offers && !sdp)) return;
    // connect() installs the peer synchronously. A fast answer can arrive
    // before the offer POST finishes, and is itself proof of delivery.
    const answer = offers && sdp && link.pc && !link.answerReceived;
    if (link.pc && !answer) return;
    try {
      if (answer) {
        link.answerReceived = true;
        await link.pc.setRemoteDescription({ type: 'answer', sdp });
        if (!signal.aborted) tunePeer(link.pc, count);
        return;
      }
      const pc = connect(link);
      if (!offers) await pc.setRemoteDescription({ type: 'offer', sdp });
      if (signal.aborted) return;
      camera?.attach(pc);
      await pc.setLocalDescription(offers ? await pc.createOffer() : await pc.createAnswer());
      if (!offers && !signal.aborted) tunePeer(pc, count);
      const description = await localDescription(pc, signal);
      if (!signal.aborted) await send({ action: offers ? 'offer' : 'answer', id, self, to, sdp: description }, signal);
    } catch (error) {
      if (signal.aborted) return;
      if ([401, 403].includes(error.response?.status)) end('You no longer have access to this call.');
      else if (answer || !link.answerReceived) failed(link);
    }
  }

  function sync(peers) {
    const nextCount = peers.length + 1;
    const resized = nextCount !== count;
    if (cameraProfile(nextCount) !== cameraProfile(count)) resizeCapture(local, nextCount);
    count = nextCount;
    for (const [key, link] of links) {
      if (!peers.some(peer => peer.key === key)) {
        dispose(link);
        links.delete(key);
      } else if (resized && link.pc) tunePeer(link.pc, count);
    }
    for (const { sdp, ...member } of peers) {
      let link = links.get(member.key);
      if (!link) {
        link = { status: 'Connecting…', abort: new AbortController() };
        link.deadline = setTimeout(() => failed(link), 30000);
        links.set(member.key, link);
      }
      link.member = member;
      negotiate(link, sdp);
    }
    publish();
  }

  async function enter(data) {
    const result = await send(data);
    id = result.id;
    self = result.self;
    iceServers = result.iceServers || [];
    if (abort.signal.aborted) return leave();
    watch = watchCall({
      request: (since, signal) => send({
        action: 'heartbeat', id, self, muted, cameraOff, ...(since === undefined ? {} : { since }),
      }, signal),
      sync(state) {
        if (state.id !== id || state.self !== self) return end('This call has ended.', false);
        sync(state.peers);
      },
      reconnecting(value) { retrying = value; publish(); },
      fail: error => end(error?.response?.data?.error || 'Call disconnected. Rejoin from the conversation.'),
      fallbackDelay: () => [...links.values()].some(link => link.status === 'Connecting…') ? 400 : 2200,
    });
    sync(result.peers);
    await watch.start();
  }

  // A failed peer negotiation cannot reuse the seat's old offer/answer.
  // Re-enter the same call without reacquiring media or unmuting the user.
  async function rejoin() {
    if (abort.signal.aborted || rejoining || !self) return;
    rejoining = true;
    const previous = self;
    self = null;
    resetLinks();
    update({ peers: [], status: 'Reconnecting…' });
    try {
      await send({ action: 'leave', id, self: previous });
      if (!abort.signal.aborted) await enter({ action: 'join', id });
    } catch (error) {
      end(error.response?.data?.error || 'Unable to reconnect. Rejoin from the conversation.');
    } finally {
      rejoining = false;
    }
  }

  async function start() {
    if (started || abort.signal.aborted) return;
    started = true;
    try {
      update({ status: 'Waiting for permission…' });
      local = await captureSpeech(captureConstraints(cameraOff ? 'voice' : kind, count));
      if (abort.signal.aborted) return releaseSpeech(local);
      setSpeechMuted(local, muted);
      for (const track of local.getAudioTracks()) track.onended = () => end('Your microphone disconnected.');
      if (kind === 'video') camera = callCamera({
        stream: local, signal: abort.signal, count: () => count,
        peers: () => [...links.values()].map(link => link.pc).filter(Boolean),
        update(changes) {
          if (changes.cameraOff !== undefined && cameraOff !== changes.cameraOff) {
            cameraOff = changes.cameraOff;
            watch?.refresh();
          }
          update(changes);
        },
      });
      update({ local, status: invitation ? 'Joining…' : 'Starting call…' });
      // Don't abort this request. If permission or the server was slow, we
      // still need its returned keys to release the reserved seat immediately.
      await enter(invitation ? { action: 'join', id: invitation.id } : { action: 'start', kind });
    } catch (error) {
      const device = cameraOff ? 'microphone' : 'camera and microphone';
      end(error.response?.data?.error || (local ? 'Could not join this call. Try again.' :
        'Check ' + device + ' access in your browser and try again.'));
    }
  }

  function setMuted(value) {
    muted = value;
    setSpeechMuted(local, muted);
    watch?.refresh();
  }

  return {
    start, end, rejoin, setMuted,
    setCameraOff: value => camera?.setCameraOff(value),
    flipCamera: () => camera?.flipCamera(),
  };
}
