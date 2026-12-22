import { notificationIsSelected, notificationQuietNow, notificationVolume } from '../../../utils/studioNotifications.js';

export function chatSoundsEnabled(prefs = {}) {
  return prefs.notificationSound === true && notificationVolume(prefs.notificationVolume) > 0 &&
    notificationIsSelected({ type: 'Chat' }, prefs);
}

// Compare the authorized room directory, never the selected page of messages.
// Search, pagination and read receipts must not replay a sound.
export function createChatAlerts({ audio, claim, onCall, onGroup, now = Date.now }) {
  let prefs = {}, zone, lastTime, ringing, dismissed, timeout, destroyed = false, epoch = 0;
  const latest = new Map();
  const groups = new Set();
  const enabled = () => !destroyed && chatSoundsEnabled(prefs) && !notificationQuietNow(prefs, new Date(now()), zone);
  const stop = () => {
    clearTimeout(timeout);
    if (!ringing) return;
    ringing = null;
    audio.stop();
    onCall(null);
  };
  function dismiss(id) {
    dismissed = id;
    if (ringing === id) stop();
  }
  function configure(preferences, studioZone) {
    prefs = preferences;
    zone = studioZone;
    if (!enabled()) {
      epoch++;
      stop();
    }
  }
  function pause() {
    epoch++;
    lastTime = undefined;
    latest.clear();
    groups.clear();
    stop();
  }
  function receive({ rooms = [], call, serverTime = now() }) {
    if (destroyed || serverTime < lastTime) return;
    const prior = lastTime;
    lastTime = serverTime;
    const incoming = call?.incoming && call.phase === 'ringing' && call.id && call.id !== dismissed;
    const peerRoom = incoming && rooms.find(r => r.key === 'dm_' + call.peer?.id);
    const remaining = (call?.expiresAt ?? serverTime + 40000) - serverTime;
    if (!incoming || !enabled() || peerRoom?.muted || peerRoom?.archived || remaining <= 0) stop();
    else if (ringing !== call.id) {
      stop();
      ringing = call.id;
      audio.ring(prefs.notificationVolume);
      onCall(call);
      timeout = setTimeout(() => dismiss(call.id), Math.min(40000, remaining));
    }
    const alerts = [];
    for (const room of rooms) {
      const { key, groupCall, unread, muted, archived, updatedAt } = room;
      const id = room.latest;
      const previous = latest.get(key);
      // A delete may reveal an older unread message. Keep the high-water mark.
      const changed = id && (!previous || id > previous);
      if (changed) latest.set(key, id);
      const freshGroup = groupCall && !groups.has(groupCall.id);
      if (freshGroup) groups.add(groupCall.id);
      if (prior === undefined || muted || archived || ringing || call?.id || room.cleared) continue;
      // Allow for a concurrent commit during the preceding directory read.
      const since = Math.max(prior - 1500, serverTime - 45000);
      if (freshGroup && !groupCall.joined && groupCall.startedAt >= since) {
        alerts.push({ _id: 'group-' + groupCall.id, group: room });
      }
      if (changed && unread && Date.parse(updatedAt) >= since) alerts.push({ _id: id });
    }
    if (groups.size > 100) for (const id of [...groups].slice(0, -50)) groups.delete(id);
    if (!alerts.length || !enabled()) return;
    const generation = epoch;
    claim(alerts).then(fresh => {
      if (generation !== epoch || !fresh.length || ringing || !enabled()) return;
      const group = fresh.find(item => item.group)?.group;
      if (group) onGroup(group);
      audio.message(group ? 'bell' : prefs.notificationTone, prefs.notificationVolume);
    }).catch(() => {}); // Storage restrictions should never block the conversation.
  }
  return { configure, receive, dismiss, pause, enabled: () => !destroyed && chatSoundsEnabled(prefs),
    destroy() { destroyed = true; pause(); audio.destroy(); } };
}
