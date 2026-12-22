import { captureConstraints, resizeCapture, tunePeer } from './callQuality.js';

// A browser without sender.setStreams() may deliver the reserved video
// track outside the audio stream. Keep both tracks on the same participant.
export function remoteMedia() {
  let stream;
  return ({ streams, track }) => {
    if (!stream) stream = streams[0] || new MediaStream([track]);
    else if (!stream.getTracks().includes(track)) stream = new MediaStream([...stream.getTracks(), track]);
    return stream;
  };
}

// Keep the original stream (and its speech processing) alive. Reserve one
// video sender even for camera-off joins so no extra offer is needed later.
export function callCamera({ stream, signal, peers, count, update }) {
  const senders = new WeakMap();
  let camera = stream.getVideoTracks()[0];
  let off = !camera;
  let busy = false;
  let turnOffRequested = false;
  let devices = [];

  function attach(pc) {
    if (camera) {
      senders.set(pc, pc.addTrack(camera, stream));
      return;
    }
    // Answerers must reuse the offered transceiver. Adding a second one
    // before setRemoteDescription would silently negotiate receive-only.
    let slot = pc.getTransceivers?.().find(t => t.receiver.track.kind === 'video');
    if (slot) {
      slot.direction = 'sendrecv';
      slot.sender.setStreams?.(stream);
    } else {
      slot = pc.addTransceiver('video', { direction: 'sendrecv', streams: [stream] });
    }
    senders.set(pc, slot.sender);
  }

  function publish(cameraError = '') {
    if (signal.aborted) return;
    update({
      cameraOff: off, cameraBusy: busy, cameraError,
      canFlip: devices.length > 1 && Boolean(camera),
      canEnable: Boolean(camera || globalThis.RTCRtpSender?.prototype?.replaceTrack),
      rear: camera?.getSettings?.().facingMode === 'environment',
    });
  }

  async function detectCameras() {
    if (!camera || !globalThis.RTCRtpSender?.prototype?.replaceTrack) return;
    try {
      devices = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
      if (!signal.aborted) update({ canFlip: devices.length > 1 && Boolean(camera) });
    } catch { /* Device enumeration is optional. */ }
  }

  function watchCamera() {
    if (!camera) return;
    camera.onended = () => {
      stream.removeTrack(camera);
      camera = null;
      off = true;
      publish('Camera disconnected. You can still use audio.');
    };
    detectCameras();
  }

  watchCamera();
  publish();

  function nextLens() {
    const { facingMode, deviceId } = camera.getSettings?.() || {};
    if (facingMode === 'user' || facingMode === 'environment') {
      return { facingMode: { exact: facingMode === 'user' ? 'environment' : 'user' } };
    }
    const index = devices.findIndex(device => device.deviceId === deviceId);
    const next = index >= 0 ? devices[(index + 1) % devices.length] : null;
    return next?.deviceId ? { deviceId: { exact: next.deviceId } } : { facingMode: { exact: 'environment' } };
  }

  // A peer can join or leave while replaceTrack is pending. Keep the new
  // track disabled until every current peer has switched successfully.
  async function replace(track) {
    const changed = new Set();
    try {
      while (!signal.aborted) {
        const pending = peers().filter(pc => senders.has(pc) && !changed.has(pc));
        if (!pending.length) return;
        const results = await Promise.allSettled(pending.map(async pc => {
          await senders.get(pc).replaceTrack(track);
          changed.add(pc);
        }));
        if (results.some((result, i) => result.status === 'rejected' && peers().includes(pending[i])))
          throw new Error('Could not switch cameras');
      }
    } catch (error) {
      await Promise.allSettled(peers().filter(pc => changed.has(pc)).map(pc => senders.get(pc).replaceTrack(camera || null)));
      throw error;
    }
  }

  async function open(flip) {
    if (busy || signal.aborted || (flip && (!camera || off || devices.length < 2))) return;
    busy = true;
    turnOffRequested = false;
    publish();
    let next;
    const discard = () => next?.stop();
    let message = '';
    try {
      const video = { ...captureConstraints('video', count()).video, ...(flip && nextLens()) };
      const capture = () => navigator.mediaDevices.getUserMedia({ audio: false, video });
      let source;
      try {
        source = await capture();
      } catch (error) {
        if (!flip || signal.aborted || !camera || !['NotReadableError', 'AbortError'].includes(error.name)) throw error;
        // Some phones allow only one open camera. Keep the microphone and
        // connections active even if opening the second lens also fails.
        camera.onended = null;
        camera.stop();
        stream.removeTrack(camera);
        camera = null;
        off = true;
        publish();
        source = await capture();
      }
      next = source.getVideoTracks()[0];
      for (const track of source.getTracks()) if (track !== next) track.stop();
      if (!next || next.readyState === 'ended') throw new Error('Camera unavailable');
      if (signal.aborted) return discard();
      next.enabled = false;
      signal.addEventListener('abort', discard, { once: true });
      if ('contentHint' in next) next.contentHint = 'motion';
      await replace(next);
      if (signal.aborted) return;
      if (camera) {
        camera.onended = null;
        stream.removeTrack(camera);
        camera.stop();
      }
      stream.addTrack(next);
      camera = next;
      off = turnOffRequested;
      camera.enabled = !off;
      watchCamera();
      resizeCapture(stream, count());
      for (const pc of peers()) tunePeer(pc, count());
    } catch {
      if (!signal.aborted) discard();
      message = flip ? 'Couldn’t switch cameras. Check your camera settings.' :
        'Camera unavailable. Check camera access and try again.';
    } finally {
      signal.removeEventListener('abort', discard);
      busy = false;
      publish(message);
    }
  }

  function setCameraOff(value) {
    if (signal.aborted || (busy && !value)) return;
    if (busy) turnOffRequested = true;
    if (!camera && !value) return open(false);
    off = value;
    if (camera) camera.enabled = !off;
    publish();
  }

  return { attach, setCameraOff, flipCamera: () => open(true) };
}
