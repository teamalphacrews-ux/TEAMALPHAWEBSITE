import { retainCaptureAudio } from './audioLevels.js';

// A single capture serves the recorder or every peer, never a graph per peer.
const captures = new WeakMap();
const modules = new WeakMap();

// Preserve quiet speech and soften only loud peaks, including any overshoot
// from the high-pass filter. Leave headroom for encoding a voice note.
const peaks = Float32Array.from({ length: 1025 }, (_, i) => {
  const x = i / 512 - 1;
  const over = Math.abs(x) - 0.75;
  return over <= 0 ? x : Math.sign(x) * (0.75 + 0.15 * Math.tanh(over / 0.15));
});

function addExpander(audio, filter, gain, signal) {
  if (!audio.audioWorklet || !globalThis.AudioWorkletNode) return;
  let ready = modules.get(audio);
  if (!ready) {
    ready = audio.audioWorklet.addModule(new URL('./speechProcessor.js?no-inline', import.meta.url));
    modules.set(audio, ready);
  }
  // The processor drives only a gain reduction. Its absence, late start or
  // failure leaves the filtered signal at unity, with no wait for call setup.
  ready.then(() => {
    if (signal.aborted) return;
    const node = new AudioWorkletNode(audio, 'studio-speech-envelope', {
      channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1],
    });
    signal.addEventListener('abort', () => {
      node.port.postMessage('stop');
      node.disconnect();
    }, { once: true });
    filter.connect(node);
    node.connect(gain.gain);
  }).catch(() => {});
}

export async function captureSpeech(constraints) {
  const raw = await navigator.mediaDevices.getUserMedia(constraints);
  const mic = raw.getAudioTracks()[0];
  if (!mic) return raw;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let lease, input, filter, gain, limiter, output;
  function disconnect() {
    lifetime.abort();
    for (const node of [input, filter, gain, limiter]) node?.disconnect();
    lease?.release();
  }
  try {
    lease = retainCaptureAudio();
    const audio = lease?.audio;
    if (!audio || audio.state !== 'running') {
      disconnect();
      return raw;
    }
    input = audio.createMediaStreamSource(raw);
    filter = audio.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 78;
    filter.Q.value = -3; // Web Audio high-pass Q is in dB. Keep the cutoff flat.
    gain = audio.createGain();
    const destination = audio.createMediaStreamDestination();
    output = destination.stream.getAudioTracks()[0];
    destination.channelCount = 1;
    input.connect(filter);
    filter.connect(gain);
    limiter = audio.createWaveShaper();
    limiter.curve = peaks;
    gain.connect(limiter);
    limiter.connect(destination);
    const stream = new MediaStream([output, ...raw.getVideoTracks()]);
    // Destination tracks don't inherit hardware disconnect notifications.
    mic.addEventListener('ended', () => output.dispatchEvent(new Event('ended')), { signal });
    const resume = () => {
      if (!document.hidden && ['suspended', 'interrupted'].includes(audio.state)) audio.resume().catch(() => {});
    };
    document.addEventListener('visibilitychange', resume, { signal });
    audio.addEventListener('statechange', resume, { signal });
    addExpander(audio, filter, gain, signal);
    captures.set(stream, { mic, disconnect });
    return stream;
  } catch {
    // A browser can support WebRTC capture without usable Web Audio routing.
    output?.stop();
    disconnect();
    return raw;
  }
}

export function setSpeechMuted(stream, muted) {
  const capture = captures.get(stream);
  if (capture) capture.mic.enabled = !muted;
  stream?.getAudioTracks().forEach(track => { track.enabled = !muted; });
}

export function releaseSpeech(stream) {
  const capture = captures.get(stream);
  if (capture) {
    captures.delete(stream);
    capture.disconnect();
    capture.mic.stop();
  }
  stream?.getTracks().forEach(track => track.stop());
}
