// One clock and one audio context for the whole call, including the local mic.
// Playback stays with the media elements. The mic filter keeps the context
// alive even while the local voice meter is removed during mute.
let captures = 0;
const meters = new Set();
let context, timer, idleTimer;

function releaseIfIdle() {
  if (meters.size) return;
  clearInterval(timer);
  timer = undefined;
  if (captures) return;
  clearTimeout(idleTimer);
  if (context && context.state !== 'closed') context.close().catch(() => {});
  context = undefined;
}

function audioContext() {
  const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Audio) return;
  if (!context || context.state === 'closed') context = new Audio({ latencyHint: 'interactive' });
  if (context.state === 'suspended' || context.state === 'interrupted') context.resume().catch(() => {});
  return context;
}

export function retainCaptureAudio() {
  const audio = audioContext();
  if (!audio) return;
  clearTimeout(idleTimer);
  captures++;
  let held = true;
  return { audio, release() {
    if (!held) return;
    held = false;
    captures--;
    releaseIfIdle();
  } };
}

// Unlock Web Audio during the initiating tap, before awaiting media permission.
// A cancelled prompt must not keep an unused context open indefinitely.
export function prepareAudioMeter() {
  try {
    if (!audioContext() || meters.size) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(releaseIfIdle, 30000);
  } catch { releaseIfIdle(); }
}

function loudness(analyser, samples) {
  analyser.getFloatTimeDomainData(samples);
  let power = 0;
  for (let i = 0; i < samples.length; i++) power += samples[i] * samples[i];
  // Map speech between -48 and -14 dBFS to 0..1 and ignore quiet room noise.
  const db = 10 * Math.log10(power / samples.length);
  return Math.max(0, Math.min(1, (db + 48) / 34));
}

function attach(stream, track, onLevel) {
  let source, analyser, audio;
  try {
    audio = audioContext();
    if (!audio) return;
    analyser = audio.createAnalyser();
    analyser.fftSize = 2048;
    source = audio.createMediaStreamSource(stream);
    source.connect(analyser);
  } catch {
    releaseIfIdle();
    return;
  }
  clearTimeout(idleTimer);
  const samples = new Float32Array(analyser.fftSize);
  let level = 0;
  function detach() {
    if (!meters.delete(sample)) return;
    source.disconnect();
    analyser.disconnect();
    releaseIfIdle();
  }
  function sample() {
    if (track.readyState === 'ended' || audio.state === 'closed') {
      detach();
      onLevel(0);
      return;
    }
    if (audio.state !== 'running' || !track.enabled || track.muted) {
      level = 0;
    } else {
      try {
        level = Math.max(loudness(analyser, samples), level * 0.58);
        if (level < 0.025) level = 0;
      } catch {
        detach();
        level = 0;
      }
    }
    onLevel(level);
  }
  meters.add(sample);
  timer ??= setInterval(() => { for (const read of meters) read(); }, 60);
  return detach;
}

export function observeAudioLevel(stream, onLevel) {
  let track, detach;
  // WebRTC may add the audio track after the video track on the same stream.
  function sync() {
    const next = stream?.getAudioTracks?.().find(item => item.readyState !== 'ended');
    if (next === track) return;
    detach?.();
    track = next;
    detach = track && attach(stream, track, onLevel);
    if (!track) onLevel(0);
  }
  onLevel(0);
  sync();
  stream?.addEventListener?.('addtrack', sync);
  stream?.addEventListener?.('removetrack', sync);
  return () => {
    stream?.removeEventListener?.('addtrack', sync);
    stream?.removeEventListener?.('removetrack', sync);
    detach?.();
  };
}
