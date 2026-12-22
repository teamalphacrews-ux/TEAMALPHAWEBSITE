import { notificationAudio, notificationTone, notificationVolume } from '../../../utils/studioNotifications.js';

const ringtone = { notes: [523.25, 783.99], spacing: .22, duration: .62 };

export function createChatAlertAudio({
  audio = notificationAudio,
  vibrate = pattern => globalThis.navigator?.vibrate?.(pattern),
  repeat = setInterval,
  cancelRepeat = clearInterval,
} = {}) {
  let destroyed = false, vibrating = false;
  let stopNotes, timer, ringVolume;
  const ready = () => !destroyed && audio.ready();

  // Only the caller's gesture can unlock sound. Never queue old messages for later.
  async function unlock() {
    if (destroyed) return false;
    await audio.prepare();
    return ready();
  }

  function buzz(pattern) {
    try { vibrating = Boolean(vibrate(pattern)); }
    catch { vibrating = false; }
  }

  function play(tone, level, pattern) {
    stopNotes?.();
    stopNotes = audio.play(tone, level);
    buzz(pattern);
  }

  function message(tone, volume) {
    const level = notificationVolume(volume);
    if (destroyed || timer != null || !level) return;
    play(notificationTone(tone), level, 55);
  }

  function ring(volume) {
    if (destroyed) return;
    ringVolume = notificationVolume(volume);
    if (!ringVolume) return stop();
    if (timer != null) return;
    const pulse = () => play(ringtone, ringVolume, [140, 90, 160]);
    pulse();
    const id = repeat(() => {
      if (timer === id) pulse();
    }, 2200);
    timer = id;
  }

  function stop() {
    if (timer != null) cancelRepeat(timer);
    timer = undefined;
    stopNotes?.();
    stopNotes = undefined;
    if (vibrating) buzz(0);
    vibrating = false;
  }

  function destroy() {
    destroyed = true;
    stop();
  }

  return { unlock, message, ring, stop, destroy, ready };
}
