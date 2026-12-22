import { captureSpeech, releaseSpeech, setSpeechMuted } from './speechCapture.js';
import { captureConstraints } from './callQuality.js';

export const MAX_BYTES = 8 * 1024 * 1024;
export const MAX_SECONDS = 5 * 60;

const images = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'];
const audio = ['audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/webm', 'audio/ogg'];
const photo = [...images, 'video/mp4'];
export const accepted = { photo, camera: images, file: ['application/pdf', ...audio], voice: audio };

export function baseMime(type) {
  return (type || '').split(';')[0].trim().toLowerCase();
}

export function fileProblem(file, mode) {
  if (!file?.size) return 'This file is empty. Choose another file.';
  if (file.size > MAX_BYTES) return 'This file is larger than 8 MB. Choose a smaller file.';
  if (!accepted[mode].includes(baseMime(file.type))) return 'Choose one of the supported formats.';
  return '';
}

export function formatSize(bytes) {
  return bytes >= 1024 ** 2 ? (bytes / 1024 ** 2).toFixed(1) + ' MB' : Math.ceil(bytes / 1024) + ' KB';
}

export function elapsed(seconds) {
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
}

// Hold the capture stream only in this session. Discard also covers an outstanding
// permission prompt whose stream arrives after the user has closed the dialog.
export function recordVoice({ onState, onTime, onError, onFile, onStream }) {
  let stream, recorder, timer;
  let active = true, stopping = false;
  let startedAt = 0, recorded = 0, bytes = 0;
  const chunks = [];
  const release = () => {
    clearInterval(timer);
    releaseSpeech(stream);
    if (recorder && stream) onStream?.(null);
    stream = null;
  };
  const discard = () => {
    active = false;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    release();
  };
  const fail = message => {
    if (!active) return;
    discard();
    onError(message);
  };
  const finish = () => {
    if (!active || stopping || !recorder) return;
    stopping = true;
    onState('finishing');
    if (recorder.state !== 'inactive') recorder.stop();
    release();
  };
  const toggle = () => {
    if (!active || stopping || !recorder || recorder.state === 'inactive') return;
    const pause = recorder.state === 'recording';
    if (pause) {
      recorded += performance.now() - startedAt;
      recorder.pause();
    } else {
      startedAt = performance.now();
      recorder.resume();
    }
    setSpeechMuted(stream, pause);
    onState(pause ? 'paused' : 'recording');
  };

  async function begin() {
    onState('requesting');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      fail('Recording is unavailable here. Use a secure browser or attach a saved audio file.');
      return;
    }
    const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm']
      .find(type => MediaRecorder.isTypeSupported(type));
    if (!mimeType) return fail('This browser can’t record a supported format. Attach a saved audio file instead.');
    stream = await captureSpeech(captureConstraints('voice'));
    if (!active) return release();
    if (globalThis.document?.hidden) return fail('Return to the conversation and tap Record to try again.');
    for (const track of stream.getAudioTracks()) {
      track.onended = () => {
        if (!stopping) fail('Microphone disconnected. Reconnect it and record again.');
      };
    }
    recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 96000 });
    recorder.ondataavailable = ({ data }) => {
      if (!active || !data.size) return;
      bytes += data.size;
      if (bytes > MAX_BYTES) return fail('The recording exceeded 8 MB. Record a shorter voice note.');
      chunks.push(data);
    };
    recorder.onerror = () => fail('Recording stopped unexpectedly. Please try again.');
    recorder.onstop = () => {
      if (!active) return;
      release();
      if (!bytes) return fail('The recording was empty. Hold the microphone closer and try again.');
      active = false;
      const type = baseMime(recorder.mimeType || mimeType);
      const ext = type === 'audio/mp4' ? 'm4a' : type.split('/')[1];
      onFile(new File(chunks, 'Voice note.' + ext, { type }));
    };
    recorder.start(1000);
    startedAt = performance.now();
    onStream?.(stream);
    onState('recording');
    timer = setInterval(() => {
      if (recorder.state !== 'recording') return;
      const seconds = Math.floor((recorded + performance.now() - startedAt) / 1000);
      onTime(Math.min(MAX_SECONDS, seconds));
      if (seconds >= MAX_SECONDS) finish();
    }, 250);
  }

  begin().catch(error => fail(error.name === 'NotAllowedError'
    ? 'Microphone access was denied. Allow access in your browser, then try again.'
    : 'Couldn’t start your microphone. Check your input device and try again.'));
  return { discard, finish, toggle };
}
