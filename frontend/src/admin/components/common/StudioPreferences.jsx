import { canAccessStudioPath } from '../../../utils/moduleAccess';
import { isWorkspaceAccountFrozen } from '../../../utils/workspaceActions';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../../../context/AuthContext';
import API from '../../../utils/apiConfig';
import { OVERVIEW_CARDS, defaultOverviewPreferences as defaultPreferences, normalizeOverviewPreferences as normalize, moveOverviewCard } from '../../../utils/overviewPreferences';
import { cancelStudioThemeTransition, transitionCommercialTheme, transitionStudioTheme } from '../../../utils/studioThemeTransition';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import { installStudioBrowserTheme } from '../../../utils/studioBrowserTheme';
import '../../studio-theme-transition.css';
export { OVERVIEW_CARDS };

const Context = createContext(null);
// Only the initial preference is different. Explicit account and device choices always win.
const workspaceDefaults = () => IS_COMMERCIAL_DEPLOYMENT ? { ...defaultPreferences(), theme: 'vision' } : defaultPreferences();
const read = key => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
const write = (key, value) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };
function preferencePatch(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  // A fresh patch is already on the current layout version; do not reintroduce
  // the finance card when somebody deliberately hides it.
  const normalized = normalize({ ...value, layoutVersion: 3 });
  const entries = Object.keys(defaultPreferences()).filter(key => Object.hasOwn(value, key)).map(key => [key, normalized[key]]);
  return entries.length ? Object.fromEntries(entries) : null;
}

export function StudioPreferencesProvider({ children }) {
  const { user, token } = useAuth();
  const frozen = isWorkspaceAccountFrozen(user);
  const storageKey = 'teamalpha-studio-preferences:' + (user?._id || user?.id || user?.email || 'current') + (user?.workspaceDataVersion > 0 ? ':epoch-' + user.workspaceDataVersion : '');
  // Remount all request state when the account/session changes. An old response can
  // never update another administrator's preference cache or queued writes.
  return <AccountPreferences key={storageKey + ':' + (token || '') + ':' + frozen} storageKey={storageKey} token={token} user={user} preview={user?.isPreview === true} frozen={frozen}>{children}</AccountPreferences>;
}

function AccountPreferences({ children, storageKey, token, preview, user, frozen }) {
  const [preferences, setPreferences] = useState(() => normalize(read(storageKey) || workspaceDefaults()));
  const [syncState, setSyncState] = useState(preview ? 'preview' : 'loading');
  const [ready, setReady] = useState(preview || !token);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  // Leave queued changes from before a freeze intact until access is restored.
  const current = useRef(preferences), pending = useRef(preview || frozen ? null : preferencePatch(read(storageKey + ':pending')));
  const intendedTheme = useRef(preferences.theme);
  const inFlight = useRef(null), timer = useRef(null), sending = useRef(false), mounted = useRef(true), hydrated = useRef(preview || !token), requestController = useRef(null);
  const location = useLocation(), navigate = useNavigate();
  const appearance = preferences.theme === 'system' ? (systemDark ? 'dark' : 'light') : preferences.theme;
  // Preserve the light/dark contract for native controls, charts and existing integrations.
  const resolvedTheme = appearance === 'vision' ? 'dark' : appearance;
  useEffect(() => { intendedTheme.current = preferences.theme; }, [preferences.theme]);
  const persistPending = useCallback(() => write(storageKey + ':pending', inFlight.current || pending.current ? { ...inFlight.current, ...pending.current } : null), [storageKey]);
  const flush = useCallback(async () => {
    if (sending.current || !hydrated.current || !pending.current || preview || frozen || !token || !mounted.current) return;
    sending.current = true;
    try {
      while (pending.current && mounted.current) {
        const patch = pending.current; pending.current = null; inFlight.current = patch; persistPending(); setSyncState('saving');
        try {
          const result = await axios.patch(API + '/api/studio/preferences', patch, { signal: requestController.current?.signal, timeout: 20000, headers: { Authorization: 'Bearer ' + token } });
          if (!mounted.current) return;
          if (!result.data?.preferences) throw new Error('Preferences were not confirmed.');
          const next = normalize({ ...result.data.preferences, ...pending.current });
          current.current = next; setPreferences(next); write(storageKey, next);
          inFlight.current = null; persistPending(); setSyncState(pending.current ? 'saving' : 'saved');
        } catch {
          if (!mounted.current) return;
          pending.current = { ...patch, ...pending.current }; inFlight.current = null;
          setSyncState(persistPending() ? 'local' : 'memory'); break;
        }
      }
    } finally { sending.current = false; }
  }, [persistPending, preview, frozen, storageKey, token]);

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController(); requestController.current = controller;
    if (token && !preview) {
      axios.get(API + '/api/studio/preferences', { signal: controller.signal, timeout: 20000, headers: { Authorization: 'Bearer ' + token } }).then(result => {
        if (!mounted.current) return;
        if (!result.data?.preferences) throw new Error('Preferences were not returned.');
        const next = normalize({ ...result.data.preferences, ...pending.current });
        current.current = next; setPreferences(next); write(storageKey, next); setSyncState(pending.current ? 'saving' : 'saved');
      }).catch(() => { if (mounted.current && !controller.signal.aborted) setSyncState(write(storageKey, current.current) ? 'local' : 'memory'); }).finally(() => {
        if (!mounted.current || controller.signal.aborted) return;
        hydrated.current = true; setReady(true); flush();
      });
    }
    return () => { mounted.current = false; controller.abort(); clearTimeout(timer.current); };
  }, [flush, preview, storageKey, token]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystemDark(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useLayoutEffect(() => {
    const html = document.documentElement;
    const previousMode = html.dataset.visionMode;
    const previous = html.getAttribute('data-studio-appearance'), previousMotion = html.getAttribute('data-studio-motion');
    if (IS_COMMERCIAL_DEPLOYMENT) {
      html.dataset.studioDesign = 'vision';
      html.dataset.visionMode = appearance;
      html.toggleAttribute('data-studio-vision', appearance === 'vision');
    }
    const previousColorTheme = html.getAttribute('data-studio-color-theme');
    html.setAttribute('data-studio-appearance', resolvedTheme);
    html.setAttribute('data-studio-motion', preferences.reduceMotion ? 'reduced' : 'standard');
    html.setAttribute('data-studio-color-theme', preferences.colorTheme);
    return () => {
      if (IS_COMMERCIAL_DEPLOYMENT) {
        delete html.dataset.studioDesign;
        delete html.dataset.studioVision;
        if (previousMode) html.dataset.visionMode = previousMode; else delete html.dataset.visionMode;
      }
      if (previous) html.setAttribute('data-studio-appearance', previous); else html.removeAttribute('data-studio-appearance');
      if (previousMotion) html.setAttribute('data-studio-motion', previousMotion); else html.removeAttribute('data-studio-motion');
      if (previousColorTheme) html.setAttribute('data-studio-color-theme', previousColorTheme); else html.removeAttribute('data-studio-color-theme');
    };
  }, [appearance, resolvedTheme, preferences.reduceMotion, preferences.colorTheme]);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--sx-user-font-scale', String(preferences.fontSizePercent / 100));
    root.dataset.studioViewSize = preferences.viewSize;
    return () => {
      root.style.removeProperty('--sx-user-font-scale');
      delete root.dataset.studioViewSize;
    };
  }, [preferences.fontSizePercent, preferences.viewSize]);
  useLayoutEffect(() => installStudioBrowserTheme(document, appearance, {
    viewportCover: IS_COMMERCIAL_DEPLOYMENT,
    canvasColor: resolvedTheme === 'dark' ? (appearance === 'vision' ? '#0d0b1b' : '#000000') : '#ffffff',
  }), [appearance, resolvedTheme]);
  useEffect(() => () => cancelStudioThemeTransition(), []);
  useEffect(() => {
    if (ready && location.pathname === '/admin' && location.state?.studioSignIn === true) navigate(canAccessStudioPath(user, preferences.landingPage) ? preferences.landingPage : '/admin', { replace: true, state: null });
  }, [ready, location.pathname, location.state, navigate, preferences.landingPage, user]);

  const update = useCallback((value, { origin } = {}) => {
    const patch = preferencePatch(value);
    if (!patch) return;
    if (patch.reduceMotion === true) {
      cancelStudioThemeTransition();
      if (intendedTheme.current !== current.current.theme) patch.theme = intendedTheme.current;
    }
    const apply = () => {
      const next = normalize({ ...current.current, ...patch }); current.current = next; setPreferences(next);
      if (frozen) return;
      const local = write(storageKey, next);
      if (preview || !token) { setSyncState(local ? 'preview' : 'memory'); return; }
      pending.current = { ...pending.current, ...patch };
      if ('visibleCards' in patch || 'cardOrder' in patch || 'layoutVersion' in patch) {
        Object.assign(pending.current, { layoutVersion: next.layoutVersion, cardOrder: next.cardOrder, visibleCards: next.visibleCards });
      }
      persistPending();
      setSyncState('saving'); clearTimeout(timer.current); timer.current = setTimeout(flush, 350);
    };
    if (Object.hasOwn(patch, 'theme')) {
      intendedTheme.current = patch.theme;
      const resolve = theme => theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;
      const transition = IS_COMMERCIAL_DEPLOYMENT ? transitionCommercialTheme : transitionStudioTheme;
      if (resolve(current.current.theme) !== resolve(patch.theme)) return transition({ origin,
        reduceMotion: patch.reduceMotion ?? current.current.reduceMotion, commit: () => flushSync(apply) });
      cancelStudioThemeTransition();
    }
    apply();
  }, [flush, persistPending, preview, frozen, storageKey, token, systemDark]);
  const toggleTheme = origin => {
    const mode = intendedTheme.current === 'system' ? (systemDark ? 'dark' : 'light') : intendedTheme.current;
    return update({ theme: mode === 'dark' ? 'light' : 'dark' }, { origin });
  };
  const toggleCard = id => update({ visibleCards: current.current.visibleCards.includes(id) ? current.current.visibleCards.filter(value => value !== id) : [...current.current.visibleCards, id] });
  const moveCard = (id, direction) => update({ cardOrder: moveOverviewCard(current.current.cardOrder, id, direction) });
  const resetCards = () => { const defaults = defaultPreferences(); update({ visibleCards: defaults.visibleCards, cardOrder: defaults.cardOrder }); };
  const retrySave = () => {
    if (frozen) return;
    if (preview || !token) { setSyncState(write(storageKey, current.current) ? 'preview' : 'memory'); return; }
    pending.current ||= current.current; persistPending(); return flush();
  };
  return <Context.Provider value={{ preferences, resolvedTheme, update, toggleTheme, toggleCard, moveCard, resetCards, resetPreferences: () => update(workspaceDefaults()), syncState: frozen ? 'frozen' : syncState, retrySave }}>{children}</Context.Provider>;
}
// eslint-disable-next-line react-refresh/only-export-components -- Shared preference provider and hook.
export function useStudioPreferences() { const context = useContext(Context); if (!context) throw new Error('Studio preferences require their provider.'); return context; }
