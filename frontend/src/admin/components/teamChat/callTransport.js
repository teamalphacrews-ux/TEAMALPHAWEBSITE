// Reuse one ICE transport for audio and video. Avoid candidate pools across
// the many simultaneous connections in a group call.
export function createPeer(iceServers = []) {
  return new RTCPeerConnection({ iceServers, bundlePolicy: 'max-bundle' });
}

export function localDescription(peer, signal) {
  if (signal.aborted) return Promise.reject(new Error('Call ended'));
  if (peer.iceGatheringState === 'complete') return Promise.resolve(peer.localDescription.sdp);
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      peer.removeEventListener('icegatheringstatechange', check);
      if (signal.aborted || !peer.localDescription) reject(new Error('Call ended'));
      else resolve(peer.localDescription.sdp);
    };
    // We send one description per side. Leave room for a delayed TURN
    // allocation, including TCP/TLS setup, without delaying complete ICE.
    const relay = peer.getConfiguration?.().iceServers?.some(({ urls }) =>
      [urls].flat().some(url => /^turns?:/i.test(url)));
    const timer = setTimeout(done, relay ? 8000 : 5000);
    const check = () => { if (peer.iceGatheringState === 'complete') done(); };
    peer.addEventListener('icegatheringstatechange', check);
    signal.addEventListener('abort', done, { once: true });
  });
}

function transient(error) {
  const code = error.response?.status;
  return !error.response || code === 408 || code === 429 || code >= 500;
}

// New servers hold one heartbeat until something changes or three seconds
// pass. A wake-up carries no private data. Reauthorize using the last applied
// revision, so a missed response can be replayed. Older servers poll normally.
export function watchCall({ request, sync, reconnecting, fail, fallbackDelay }) {
  let timer, expiry, pending, revision;
  let retries = 0;
  let stopped = false;

  function stop() {
    stopped = true;
    clearTimeout(timer);
    clearTimeout(expiry);
    pending?.abort();
  }

  function armExpiry() {
    clearTimeout(expiry);
    // Stop media before the API expires an idle seat at 30 seconds.
    expiry = setTimeout(() => fail(), 24000);
  }

  async function poll() {
    if (stopped) return;
    const controller = new AbortController();
    pending = controller;
    let result;
    try {
      result = await request(revision, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (!transient(error) || retries >= 3) return fail(error);
      timer = setTimeout(poll, 1000 * 2 ** retries);
      retries++;
      reconnecting(true);
      return;
    }
    if (controller.signal.aborted) return;
    pending = null;
    armExpiry();
    if (retries) {
      retries = 0;
      reconnecting(false);
    }
    if (typeof result?.wake !== 'boolean') {
      try {
        await sync(result);
        revision = result.revision;
      } catch (error) {
        if (!stopped) fail(error);
        return;
      }
    }
    if (!stopped) timer = setTimeout(poll, revision === undefined ? fallbackDelay() : 0);
  }

  // Send mute/camera changes promptly, coalescing adjacent button presses.
  function refresh() {
    if (stopped || !pending || retries || revision === undefined) return;
    pending.abort();
    pending = null;
    timer = setTimeout(poll, 0);
  }

  function start() {
    armExpiry();
    return poll();
  }

  return { start, stop, refresh };
}
