import { createContext, useSyncExternalStore } from 'react';

export const FocusPanelContext = createContext(null);

const minute = 60000;
const hour = 60 * minute;
const listeners = new Set();
const empty = { scope: '', sessions: [], minutes: 25, active: null, now: 0, persistent: true };
let state = empty;
let save = null;

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const snapshot = () => state;
export const useFocusSession = () => useSyncExternalStore(subscribe, snapshot, () => empty);
const active = () => Boolean(state.active);
export const useFocusActive = () => useSyncExternalStore(subscribe, active, () => false);
export const isFocusActive = () => Boolean(state.active && state.active.end > Date.now());

function update(next) {
  state = next;
  listeners.forEach(notify => notify());
}

export const validMinutes = n => Number.isInteger(n) && n >= 1 && n <= 240;
export function countdown(ms) {
  const secs = Math.max(0, Math.ceil(ms / 1000));
  return [Math.floor(secs / 60), secs % 60].map(n => String(n).padStart(2, '0')).join(':');
}

export function duration(ms) {
  if (ms > 0 && ms < minute) return '<1m';
  const mins = Math.floor(ms / minute);
  return mins >= 60 ? Math.floor(mins / 60) + 'h ' + mins % 60 + 'm' : mins + 'm';
}

export function focusStats(sessions, now) {
  const today = new Date(now).setHours(0, 0, 0, 0);
  const currentHour = new Date(now).setMinutes(0, 0, 0);
  const bars = Array.from({length: 12}, (_, i) => ({ start: currentHour - (11 - i) * hour, time: 0 }));
  const overlap = (a, b, start, end = now) => Math.max(0, Math.min(b, end, now) - Math.max(a, start));
  let deep = 0, recent = 0, recentTotal = 0, longest = 0;
  for (const session of sessions) {
    recentTotal += overlap(session.start, session.end, now - hour);
    for (const [a,b] of session.spans) {
      deep += overlap(a, b, today);
      recent += overlap(a, b, now - hour);
      longest = Math.max(longest, overlap(a, b, bars[0].start));
      for (const bar of bars) bar.time += overlap(a, b, bar.start, bar.start + hour);
    }
  }
  const peak = bars.reduce((best, bar) => bar.time > best.time ? bar : best, bars[0]);
  const quality = recentTotal < 1000 ? null : Math.min(100, Math.round(recent / recentTotal * 100));
  return { deep, quality, longest, bars, peak: peak.time ? peak : null };
}

// Keep only local session times. No page URLs, messages or content are collected.
function recentSessions(rows, now) {
  if (!Array.isArray(rows)) return [];
  return rows.filter(row => row && typeof row.id === 'string' &&
    Number.isSafeInteger(row.start) && row.start <= now && Number.isSafeInteger(row.end) &&
    row.end >= row.start && row.end - row.start <= 240 * minute && row.end > now - 25 * hour &&
    Array.isArray(row.spans) && row.spans.every(pair => Array.isArray(pair) && pair.length === 2 &&
      pair.every(Number.isSafeInteger) && pair[0] >= row.start && pair[0] <= pair[1] && pair[1] <= row.end));
}

function credit(session, from, now) {
  const until = Math.min(now, session.end);
  if (!from || from >= until) return session;
  const spans = [...session.spans];
  const last = spans.at(-1);
  if (last && last[1] >= from) spans[spans.length - 1] = [last[0], Math.max(last[1], until)];
  else spans.push([Math.max(from, session.start), until]);
  return { ...session, spans };
}

export function startSession(run, minutes) {
  if (!save || !validMinutes(minutes) || isFocusActive() || run.end <= Date.now()) return false;
  return save('start', { ...run, minutes, spans: [] });
}

export function endSession(id) {
  if (id === state.active?.id) return save?.('end', state.active);
}

// The deadline is absolute. Clock ticks only refresh subscribers with a timer,
// never the whole workspace. Hidden tabs reconcile from storage on return.
export function mountFocusSession(scope, onFinish) {
  const key = 'sx-focus-v1:' + scope;
  let tick, since = 0, synced = 0, persistent = true;
  function read(now) {
    try {
      const stored = JSON.parse(localStorage.getItem(key) || 'null');
      return { minutes: validMinutes(stored?.minutes) ? stored.minutes : 25, sessions: recentSessions(stored?.sessions, now) };
    } catch {
      persistent = false;
      return state.scope === scope ? state : empty;
    }
  }
  function warn(event) {
    if (!isFocusActive()) return;
    event.preventDefault();
    event.returnValue = true;
  }
  function sync(action, run) {
    const now = Date.now();
    const previous = state.scope === scope ? state.active : null;
    const refresh = action !== 'tick' || now - synced >= 10000 || previous?.end <= now;
    const saved = refresh && persistent ? read(now) : state;
    let sessions = saved.sessions, minutes = saved.minutes;
    let latest = sessions.at(-1);
    const same = previous && latest?.id === previous.id;
    const start = action === 'start', stop = action === 'end';
    if (start && latest?.end > now) return false;
    if (stop && (!same || run.id !== latest.id)) return false;
    if (same && (since || stop)) {
      latest = credit(latest, since, now);
      if (stop) latest = { ...latest, end: Math.min(latest.end, now) };
      sessions = [...sessions.slice(0, -1), latest];
    }
    if (start) {
      latest = run;
      minutes = run.minutes;
      sessions = [...sessions, latest];
    }
    const running = latest?.end > now ? latest : null;
    if (refresh) {
      synced = now;
      if (start || stop || (same && since && action !== 'storage')) {
        try { localStorage.setItem(key, JSON.stringify({ minutes, sessions })); }
        catch { persistent = false; }
      }
      since = running && document.visibilityState === 'visible' && document.hasFocus() &&
        action !== 'blur' && action !== 'pagehide' ? now : 0;
    }
    update({ scope, active: running, minutes, sessions, now, persistent });
    if (Boolean(previous) !== Boolean(running) || action === 'mount') {
      clearInterval(tick);
      tick = setInterval(() => sync('tick'), running ? 1000 : 60000);
      if (running) window.addEventListener('beforeunload', warn);
      else window.removeEventListener('beforeunload', warn);
    }
    if (!running && previous && !stop && previous.end <= now && !document.hidden) onFinish(previous);
    return true;
  }
  const changed = event => sync(event.type);
  const storage = event => { if (!event.key || event.key === key) sync('storage'); };
  const events = ['blur','focus','pagehide','pageshow'];
  save = sync;
  sync('mount');
  for (const event of events) window.addEventListener(event, changed);
  window.addEventListener('storage', storage);
  document.addEventListener('visibilitychange', changed);
  return () => {
    if (since) sync('pagehide');
    clearInterval(tick);
    for (const event of events) window.removeEventListener(event, changed);
    window.removeEventListener('storage', storage);
    window.removeEventListener('beforeunload', warn);
    document.removeEventListener('visibilitychange', changed);
    save = null;
    update(empty);
  };
}
