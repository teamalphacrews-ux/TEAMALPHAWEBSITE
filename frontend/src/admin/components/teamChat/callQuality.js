// Counts include the local participant. Capture once and share the track
// across every connection, even when a room grows or shrinks.
const pair = { width: 1280, height: 720, fps: 30, bitrate: 2400000 };
const group = { width: 640, height: 360, fps: 24, bitrate: 900000 };
const large = { width: 320, height: 180, fps: 15, bitrate: 300000 };
export const cameraProfile = count => count > 6 ? large : count > 2 ? group : pair;

function cameraConstraints({ width, height, fps }) {
  return { width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: fps } };
}

export function captureConstraints(kind, participantCount = 2) {
  return {
    audio: {
      echoCancellation: true, noiseSuppression: true, autoGainControl: true,
      channelCount: { ideal: 1 }, sampleRate: { ideal: 48000 }, latency: { ideal: 0.02 },
    },
    video: kind === 'video' ? cameraConstraints(cameraProfile(participantCount)) : false,
  };
}

// A camera resize or sender update can outlast a membership change. Serialize
// per device/sender, applying only the latest target after any pending work.
const changes = new WeakMap();
const transient = new Set(['AbortError', 'InvalidStateError', 'InvalidModificationError', 'NotReadableError', 'OperationError']);
function adjust(target, value, apply) {
  const state = changes.get(target) || {};
  state.next = value;
  if (!state.pending && state.next !== state.last) {
    changes.set(target, state);
    state.pending = Promise.resolve().then(async () => {
      let retry;
      while (state.next !== state.last) {
        const requested = state.next;
        try {
          await apply(requested, retry === requested);
          state.last = requested;
          retry = undefined;
        } catch (error) {
          if (state.next !== requested) continue;
          // A device can be busy or a sender transaction can expire. Retry
          // once with fresh parameters, leaving failures uncached.
          const unsupportedHint = target.track?.kind === 'video' &&
            ['TypeError', 'NotSupportedError'].includes(error?.name);
          if (retry === requested || !(unsupportedHint || transient.has(error?.name))) break;
          retry = requested;
          await new Promise(resolve => setTimeout(resolve, 120));
        }
      }
      state.pending = null;
    });
  }
  return state.pending;
}

export async function resizeCapture(stream, participantCount) {
  const camera = stream?.getVideoTracks?.()[0];
  if (!camera?.applyConstraints) return;
  await adjust(camera, cameraProfile(participantCount), profile => {
    if (camera.readyState === 'ended') return;
    // applyConstraints replaces the complete constraint set. Keep the lens
    // selected by Flip when the group changes resolution tiers.
    const { deviceId, facingMode } = camera.getConstraints?.() || {};
    return camera.applyConstraints({
      ...cameraConstraints(profile),
      ...(deviceId && { deviceId }), ...(facingMode && { facingMode }),
    });
  });
}

async function tuneSender(sender, target, retry) {
  const track = sender.track;
  if (!track || track.readyState === 'ended') return;
  const speech = target === 'speech';
  if ('contentHint' in track && !track.contentHint) track.contentHint = speech ? 'speech' : 'motion';
  if (!sender.getParameters || !sender.setParameters) return;

  // addTrack negotiates one encoding. Keep the browser's transaction ID,
  // negotiated fields, mute state and congestion control intact.
  const parameters = sender.getParameters();
  if (parameters.encodings?.length !== 1) return;
  const [encoding] = parameters.encodings;
  if (speech) {
    encoding.priority = 'high';
    if ('networkPriority' in encoding) encoding.networkPriority = 'high';
  } else {
    const profile = cameraProfile(target);
    // Each peer needs its own upload. Divide the total video budget across
    // those uploads and leave the microphone free to adapt independently.
    encoding.maxBitrate = Math.min(profile.bitrate, Math.floor(pair.bitrate / Math.max(1, target - 1)));
    encoding.maxFramerate = profile.fps;
    // Allow a frame-rate tradeoff for clearer faces, except in the 15 fps
    // tier. Some engines expose this preference but reject writes to it.
    if (!retry && 'degradationPreference' in parameters)
      parameters.degradationPreference = profile.fps > 15 ? 'maintain-resolution' : 'balanced';
  }
  await sender.setParameters(parameters);
}

export async function tunePeer(pc, participantCount = 2) {
  if (!pc?.getSenders || pc.localDescription === null || pc.remoteDescription === null ||
      (pc.signalingState && pc.signalingState !== 'stable')) return;
  const closed = () => pc.connectionState === 'closed' || pc.signalingState === 'closed';
  if (closed()) return;
  const count = Number.isFinite(participantCount) ? participantCount : 2;
  let senders;
  try { senders = pc.getSenders(); } catch { return; }
  await Promise.all(senders.map(sender => {
    if (!sender.track) return;
    return adjust(sender, sender.track.kind === 'audio' ? 'speech' : count, (target, retry) => {
      if (!closed()) return tuneSender(sender, target, retry);
    });
  }));
}
