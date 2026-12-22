import { useEffect, useRef } from 'react';
import { observeAudioLevel } from './audioLevels';
import './voiceMeter.css';

function waveform(samples, wide) {
  let path = '';
  for (let i = 0; i < samples.length; i++) {
    const weight = wide ? 1 : 1 - Math.abs(i - 2) * 0.26;
    const height = Math.round(samples[i] * (wide ? 19 : 8) * weight);
    path += `M${i * 5 + 2} ${-height}V${height}`;
  }
  return path;
}

// Draw only the SVG path, without re-rendering the call or its media feeds.
// The recording shows recent levels only. It never holds a second audio copy.
export function VoiceMeter({ stream, label, recording = false, paused = false }) {
  const meter = useRef(null);
  const history = useRef(new Float32Array(recording ? 48 : 5));

  useEffect(() => {
    const node = meter.current;
    const samples = history.current;
    if (paused) {
      node.setAttribute('aria-valuenow', '0');
      node.dataset.speaking = 'false';
      return;
    }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let lastDraw = -Infinity;
    let lastPath = '';
    let speakingUntil = 0;
    return observeAudioLevel(stream, level => {
      samples.copyWithin(0, 1);
      samples[samples.length - 1] = level;
      const now = performance.now();
      if (level > 0.1) speakingUntil = now + 190;
      if (reduced.matches && now - lastDraw < 240) return;
      lastDraw = now;
      const speaking = String(now < speakingUntil);
      if (node.dataset.speaking !== speaking) node.dataset.speaking = speaking;
      const path = waveform(samples, recording);
      if (path !== lastPath) {
        node.firstElementChild.setAttribute('d', path);
        node.setAttribute('aria-valuenow', String(Math.round(level * 100)));
        lastPath = path;
      }
    });
  }, [stream, recording, paused]);

  return <svg ref={meter} className={recording ? 'tc-voice-meter tc-record-wave' : 'tc-voice-meter'}
    viewBox={recording ? '0 -22 240 44' : '0 -10 24 20'}
    role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={0}>
    <path fill="none" stroke="currentColor" strokeWidth={recording ? 3 : 3.5} strokeLinecap="round" />
  </svg>;
}
