import { createContext, useContext, useState, useCallback, useMemo, useEffect, useEffectEvent, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {clearLocalDrafts,draftScope} from '../offline/draftVault';
import {disconnectNativeDevice} from '../native/deviceFeatures';
import API from '../utils/apiConfig';
import { notifyNativeWorkspaceChanged } from '../native/nativeCapabilities';
import { reconcileWorkspaceDataEpoch } from '../utils/workspaceDataEpoch';
import { clearAccountStorage, confirmedDeletionScopes } from '../utils/accountCleanup';
import { cleanSessionToken as cleanToken, draftScopeToPurge, isCurrentSession, sessionIdentity, shouldRedirectExpiredSession, verifyStoredSession } from '../utils/authSession';

const AuthContext = createContext();
const readStoredSession = () => {
  try {
    const rawToken = localStorage.getItem('token');
    const token = cleanToken(rawToken);
    if (token && rawToken !== token) localStorage.setItem('token', token);
    const user = JSON.parse(localStorage.getItem('user') || 'null');
    if (user && user.role !== 'admin') {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      return { token: null, user: null };
    }
    return token && user && typeof user === 'object' ? { token, user } : { token: null, user: null };
  } catch { return { token: null, user: null }; }
};

export const AuthProvider = ({ children }) => {
  const [session, setSession] = useState(readStoredSession);
  const identity = sessionIdentity(session);
  const [verification, setVerification] = useState({ identity: '', status: '' });
  const navigate = useNavigate();
  const location = useLocation();
  const platformRoute = /^\/platform\/?$/i.test(location.pathname);
  const workspaceRoute = shouldRedirectExpiredSession(location.pathname);
  const verificationScope = workspaceRoute ? '/admin' : location.pathname;
  const currentSession=useRef(session);
  const lastDraftScope = useRef(draftScope(session.user));
  const replaceSession = useCallback(next => { currentSession.current = next; setSession(next); }, []);
  // BrowserRouter changes navigate on each pathname. Expiry needs the latest
  // destination without restarting verification or resetting the activity timer.
  const expireSession = useEffectEvent(expectedIdentity => {
    if (!isCurrentSession(expectedIdentity, currentSession.current, readStoredSession())) return;
    localStorage.removeItem('token'); localStorage.removeItem('user');
    notifyNativeWorkspaceChanged();
    // An expired session is recoverable. Keep encrypted drafts for re-sign-in.
    replaceSession({ user: null, token: null });
    if (workspaceRoute) navigate('/auth', { replace: true, state: { reason: 'session-expired' } });
  });
  const login = useCallback(async (user, userToken) => {
    const token = cleanToken(userToken);
    if (!token || user?.role !== 'admin') return;
    const old=readStoredSession();
    await reconcileWorkspaceDataEpoch(user, { storage: localStorage, purgeDrafts: clearLocalDrafts, scope: draftScope(user) });
    const nextScope = draftScope(user), purgeScope = draftScopeToPurge(lastDraftScope.current, nextScope, { verified: true });
    if (purgeScope) await clearLocalDrafts(purgeScope);
    if(old.token&&old.token!==token)await disconnectNativeDevice(old.token);
    lastDraftScope.current = nextScope;
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(user));
    notifyNativeWorkspaceChanged();
    replaceSession({ token, user });
    // Only a fresh sign-in should open the person's preferred start page.
    navigate('/admin', { state: { studioSignIn: true } });
  }, [navigate, replaceSession]);
  const logout = useCallback(async () => {
    const token = localStorage.getItem('token');
    if (token) fetch(API + '/api/studio/security/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, keepalive: true }).catch(() => {});
    const previousScope=draftScopeToPurge(lastDraftScope.current || draftScope(currentSession.current.user), '', { explicitLogout: true });
    Object.keys(localStorage).forEach(key => { if (key.startsWith('gallery_unlocked_')) localStorage.removeItem(key); });
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    notifyNativeWorkspaceChanged();
    replaceSession({ user: null, token: null });
    lastDraftScope.current = '';
    navigate('/auth');
    if (previousScope) await clearLocalDrafts(previousScope);
    await disconnectNativeDevice(token);
  }, [navigate, replaceSession]);
  const completeAccountDeletion = useCallback(async (expectedToken, result) => {
    const scopes = confirmedDeletionScopes(expectedToken, result, currentSession.current, localStorage);
    if (!scopes) return false;
    // The server has already revoked sessions and device registrations. Drop
    // this login synchronously, before waiting on encrypted device storage.
    const cleanup = clearAccountStorage(scopes, localStorage);
    window.dispatchEvent(new Event('studio-device-disconnect'));
    notifyNativeWorkspaceChanged();
    lastDraftScope.current = '';
    const signedOut = { user: null, token: null, accountDeleted: true };
    replaceSession(signedOut);
    navigate('/studio-os/login', { replace: true });
    if (!await cleanup && currentSession.current === signedOut) {
      replaceSession({ ...signedOut, deviceCleanupFailed: true });
    }
    return true;
  }, [navigate, replaceSession]);
  useEffect(()=>{
    const changed = event => {
      if (event.key !== 'user' && event.key !== 'token') return;
      const next = readStoredSession(), old = currentSession.current;
      if (sessionIdentity(old) !== sessionIdentity(next)) {
        notifyNativeWorkspaceChanged();
        replaceSession(next);
      } else if (old.user?.frozen !== next.user?.frozen ||
          old.user?.workspace?.setupRequired !== next.user?.workspace?.setupRequired ||
          old.user?.workspace?.planId !== next.user?.workspace?.planId) {
        replaceSession(next);
      }
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [replaceSession]);
  useEffect(() => {
    if (platformRoute || !session.token || session.user?.isPreview === true) return;
    const controller = new AbortController(), token = session.token;
    const stillCurrent = () => !controller.signal.aborted && isCurrentSession(identity, currentSession.current, readStoredSession());
    verifyStoredSession(session, { fetcher: fetch, api: API, signal: controller.signal }).then(async result => {
      if (!stillCurrent()) return;
      if (result.status === 'expired') { expireSession(identity); return; }
      if (result.status === 'valid') {
        await reconcileWorkspaceDataEpoch(result.user, { storage: localStorage, purgeDrafts: clearLocalDrafts, scope: draftScope(result.user) });
        if (!stillCurrent()) return;
        const nextScope = draftScope(result.user), purgeScope = draftScopeToPurge(lastDraftScope.current, nextScope, { verified: true });
        if (purgeScope) await clearLocalDrafts(purgeScope);
        if (!stillCurrent()) return;
        lastDraftScope.current = nextScope;
        localStorage.setItem('user', JSON.stringify(result.user));
        replaceSession({ token, user: result.user });
      }
      setVerification({ identity, status: result.status });
    });
    return () => controller.abort();
    // Recheck at route boundaries, but not on tab switches or profile updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity, replaceSession, platformRoute, verificationScope]);
  useEffect(() => {
    if (platformRoute || !session.token || session.user?.role !== 'admin' || session.user?.isPreview === true || verification.identity !== identity) return;
    let lastActivity = 0;
    const controller = new AbortController();
    const activity = event => {
      if ((event && !event.isTrusted) || document.visibilityState === 'hidden' || Date.now() - lastActivity < 60000) return;
      lastActivity = Date.now();
      fetch(API + '/api/studio/security/activity', { method: 'POST', headers: { Authorization: 'Bearer ' + session.token }, signal: controller.signal }).then(result => { if (!controller.signal.aborted && result.status === 401) expireSession(identity); }).catch(() => {});
    };
    activity();
    const events = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
    events.forEach(event => window.addEventListener(event, activity, { passive: true, capture: true }));
    return () => { controller.abort(); events.forEach(event => window.removeEventListener(event, activity, { capture: true })); };
  }, [identity, session.token, session.user?.role, session.user?.isPreview, verification.identity, platformRoute]);
  const updateUser = useCallback((userData, expectedToken) => {
    const current = currentSession.current;
    if ((expectedToken && expectedToken !== current.token) || !isCurrentSession(identity, current, readStoredSession())) return;
    const next = { ...current, user: { ...current.user, ...userData } };
    if (sessionIdentity(next) !== identity) return;
    localStorage.setItem('user', JSON.stringify(next.user));
    replaceSession(next);
  }, [identity, replaceSession]);
  const loading = Boolean(session.token && session.user?.isPreview !== true && verification.identity !== identity);
  const sessionError = verification.identity === identity && verification.status === 'unavailable' ? 'Your studio connection is temporarily unavailable. Your sign-in and local drafts have been kept.' : '';
  const value = useMemo(() => ({ ...session, loading, sessionError, login, logout, updateUser, completeAccountDeletion }),
    [session, loading, sessionError, login, logout, updateUser, completeAccountDeletion]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
// eslint-disable-next-line react-refresh/only-export-components -- Preserve the existing provider and consumer-hook import API.
export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};
