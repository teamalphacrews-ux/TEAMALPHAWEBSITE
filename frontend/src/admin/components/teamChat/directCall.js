import { captureConstraints, tunePeer } from './callQuality.js';
import { createPeer, localDescription, watchCall } from './callTransport.js';
import { captureSpeech, releaseSpeech, setSpeechMuted } from './speechCapture.js';

const noConnection = 'These networks could not connect directly. Try a meeting link instead.';

export function directCall({ invitation, kind, room, request, update }) {
  const abort = new AbortController();
  let id = invitation?.id;
  let local, peer, deadline, disconnect;
  let started = false;
  let joined = false;
  let connectedBefore = false;
  let retrying = false;
  let muted = false;
  let cameraOff = kind !== 'video';

  function status() {
    if (abort.signal.aborted) return;
    const label = retrying || disconnect ? 'Reconnecting…' : connectedBefore ? 'Connected' :
      joined || invitation ? 'Connecting…' : 'Calling…';
    update({ status: label, connectedBefore });
  }

  const watch = watchCall({
    request: (since, signal) => request('post', '/calls', {
      data: { action: 'heartbeat', id, ...(since === undefined ? {} : { since, muted, cameraOff }) }, signal,
    }),
    sync,
    reconnecting(value) { retrying = value; status(); },
    fail: error => end(error?.response?.data?.error || (connectedBefore ? 'Call disconnected' : noConnection)),
    fallbackDelay: () => connectedBefore ? 3500 : 400,
  });

  function end(message, notify = true) {
    if (abort.signal.aborted) return;
    abort.abort();
    watch.stop();
    clearTimeout(deadline);
    clearTimeout(disconnect);
    releaseSpeech(local);
    peer?.close();
    if (id && notify) request('post', '/calls', { data: { action: 'end', id } }).catch(() => {});
    if (message) update({ ended: message, local: null, remote: null });
  }

  function connect(iceServers) {
    const pc = createPeer(iceServers);
    pc.ontrack = event => {
      if (!abort.signal.aborted && event.streams[0]) update({ remote: event.streams[0] });
    };
    pc.onconnectionstatechange = () => {
      if (abort.signal.aborted) return;
      if (pc.connectionState === 'connected') {
        clearTimeout(deadline);
        clearTimeout(disconnect);
        disconnect = null;
        connectedBefore = true;
        status();
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        end(connectedBefore ? 'Call disconnected' : noConnection);
      } else if (pc.connectionState === 'disconnected' && !disconnect) {
        // Wi-Fi handoffs can briefly disconnect ICE while media recovers.
        disconnect = setTimeout(() => end('Call disconnected'), 10000);
        status();
      }
    };
    peer = pc;
    for (const track of local.getTracks()) pc.addTrack(track, local);
  }

  async function sync(state) {
    if (state.id !== id) return end(joined ? 'Call ended' : 'Call declined or unanswered', false);
    if (state.phase === 'ringing') return;
    if (!joined) {
      joined = true;
      status();
      clearTimeout(deadline);
      deadline = setTimeout(() => end(noConnection), 27000);
      connect(state.iceServers);
    }
    update({ remoteMuted: !!state.remoteMuted, remoteCameraOff: !!state.remoteCameraOff });
    if (!invitation && state.phase === 'active' && state.sdp && !peer.remoteDescription) {
      await peer.setRemoteDescription({ type: 'answer', sdp: state.sdp });
      if (!abort.signal.aborted) tunePeer(peer, 2);
      return;
    }
    if (peer.localDescription) return;
    if (invitation) {
      if (state.phase !== 'offered' || !state.sdp) return;
      await peer.setRemoteDescription({ type: 'offer', sdp: state.sdp });
    } else if (state.phase !== 'joining') return;
    await peer.setLocalDescription(invitation ? await peer.createAnswer() : await peer.createOffer());
    if (invitation && !abort.signal.aborted) tunePeer(peer, 2);
    const sdp = await localDescription(peer, abort.signal);
    if (!abort.signal.aborted) await request('post', '/calls', {
      data: { action: invitation ? 'answer' : 'offer', id, sdp }, signal: abort.signal,
    });
  }

  async function start() {
    if (started || abort.signal.aborted) return;
    started = true;
    try {
      update({ status: 'Waiting for permission…' });
      local = await captureSpeech(captureConstraints(kind, 2));
      if (abort.signal.aborted) return releaseSpeech(local);
      for (const track of local.getTracks()) track.onended = () => end('Your camera or microphone disconnected.');
      update({ local, status: invitation ? 'Connecting…' : 'Calling…' });
      deadline = setTimeout(() => end('Call unanswered'), 42000);
      const data = invitation ? { action: 'accept', id } : { action: 'ring', room, kind };
      const result = await request('post', '/calls', { data });
      id = result.id;
      if (abort.signal.aborted) {
        // A slow invitation can arrive after the user has pressed End call.
        if (!invitation) request('post', '/calls', { data: { action: 'end', id } }).catch(() => {});
        return;
      }
      await watch.start();
    } catch (error) {
      const denied = kind === 'video' ? 'camera and microphone' : 'microphone';
      end(error.response?.data?.error || (local ? 'Could not start the call. Try again.' :
        'Check ' + denied + ' access in your browser and try again.'));
    }
  }

  function setMuted(value) {
    muted = value;
    setSpeechMuted(local, muted);
    watch.refresh();
  }

  function setCameraOff(value) {
    if (!local?.getVideoTracks().length) return;
    cameraOff = value;
    local.getVideoTracks().forEach(track => { track.enabled = !cameraOff; });
    watch.refresh();
  }

  return { start, end, setMuted, setCameraOff };
}
