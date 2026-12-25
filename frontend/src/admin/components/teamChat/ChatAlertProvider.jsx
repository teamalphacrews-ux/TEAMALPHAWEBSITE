import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { PhoneIncoming, Video, X } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { useStudioIdentity } from '../../../utils/studioIdentity';
import { claimNotificationAlerts } from '../../../utils/studioNotifications';
import { canWriteWorkspaceModule } from '../../../utils/workspaceActions';
import { workspaceId } from '../../../saas/workspaceValues';
import { useStudioPreferences } from '../common/StudioPreferences';
import { useFocusActive } from '../../focus/focusSession';
import { ChatAlertContext } from './chatAlertContext';
import { chatSoundsEnabled, createChatAlerts } from './chatAlerts';
import { createChatAlertAudio } from './chatAlertAudio';
import { watchChatUpdates } from './chatUpdates';
import { chatRequest } from './chatData';
import { isPhone } from './chatViewport';
import './chatAlerts.css';

// Reuse Team Chat's directory while it is visible. On other pages only fetch
// authorized alert metadata after a wake, a reconnect, or a missed-event check.
function watchOtherPages(alerts) {
  const controller = new AbortController();
  let timer, pending = false, again = false;
  const { signal } = controller;
  async function load() {
    clearTimeout(timer);
    if (signal.aborted || document.hidden || navigator.onLine === false) return;
    if (pending) { again = true; return; }
    pending = true;
    let delay = 30000;
    try {
      const snapshot = await chatRequest('get', '/alerts', { signal });
      if (signal.aborted || document.hidden) return;
      alerts.receive(snapshot);
      if (snapshot.call?.phase === 'ringing') delay = 2000;
    } catch (err) {
      if (signal.aborted) return;
      alerts.pause();
      if ([401, 403, 404].includes(err.response?.status)) return;
    } finally { pending = false; }
    timer = setTimeout(load, again ? 100 : delay);
    again = false;
  }
  const stop = watchChatUpdates(chatRequest, load);
  document.addEventListener('visibilitychange', load);
  window.addEventListener('online', load);
  load();
  return () => {
    stop();
    controller.abort();
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', load);
    window.removeEventListener('online', load);
  };
}

export default function ChatAlertProvider({ children }) {
  const { user } = useAuth();
  const { preferences } = useStudioPreferences();
  const { identity } = useStudioIdentity();
  const { pathname, search } = useLocation();
  const inChat = pathname.replace(/\/$/, '') === '/admin/team-chat';
  const params = new URLSearchParams(search);
  const selected = params.get('project') ? 'project_' + params.get('project') : params.get('room');
  const focusActive = useFocusActive();
  // Retire the alert service, including active rings and pending claims.
  // Conversations keep syncing and resume on a fresh alert baseline.
  const scope = !focusActive && user?.workspace && canWriteWorkspaceModule(user, 'teamChat') ?
    [workspaceId(user.workspace), workspaceId(user), user.workspaceDataVersion].join('/') : '';
  const enabled = Boolean(scope && chatSoundsEnabled(preferences));
  const alerts = useRef(null);
  const [call, setCall] = useState(null);
  const [group, setGroup] = useState(null);
  const handlers = useMemo(() => ({
    receive: snapshot => { if (!document.hidden) alerts.current?.receive(snapshot); },
    dismiss: id => alerts.current?.dismiss(id),
    pause: () => alerts.current?.pause(),
  }), []);

  useEffect(() => {
    // Prime message IDs even while muted. Enabling sound and immediately
    // receiving a message should not treat that new message as history.
    if (!scope) return;
    const audio = createChatAlertAudio();
    const service = createChatAlerts({
      audio, claim: items => claimNotificationAlerts('chat/' + scope, items),
      onCall: setCall, onGroup: setGroup,
    });
    alerts.current = service;
    const unlock = event => {
      if (event.isTrusted && service.enabled() && !audio.ready()) audio.unlock();
    };
    const pause = () => { service.pause(); setGroup(null); };
    const hide = () => { if (document.hidden) pause(); };
    const gestures = ['pointerdown', 'touchend', 'keydown', 'click'];
    for (const name of gestures) window.addEventListener(name, unlock, { capture: true, passive: true });
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('offline', pause);
    window.addEventListener('pagehide', pause);
    return () => {
      for (const name of gestures) window.removeEventListener(name, unlock, true);
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('offline', pause);
      window.removeEventListener('pagehide', pause);
      alerts.current = null;
      service.destroy();
      setGroup(null);
    };
  }, [scope]);
  useEffect(() => {
    alerts.current?.configure(preferences, identity?.timezone);
  }, [scope, enabled, preferences, identity?.timezone]);
  useEffect(() => {
    if (enabled && !inChat && alerts.current) return watchOtherPages(alerts.current);
  }, [scope, enabled, inChat]);
  useEffect(() => {
    if (!group) return;
    const id = setTimeout(() => setGroup(null), 8500);
    return () => clearTimeout(id);
  }, [group]);

  // The open room already replaces its call buttons with Join. Keep it reachable.
  const joiningHere = group && inChat && (selected === group.key ||
    (!selected && group.key === 'general' && !isPhone()));
  const room = call ? 'dm_' + call.peer.id : !joiningHere && group?.key;
  const video = (call || group?.groupCall)?.kind === 'video';
  return <ChatAlertContext.Provider value={handlers}>
    {children}
    {enabled && room && (!call || !inChat) && <aside className="tc-call-notice" role="alert">
      {video ? <Video size={20} /> : <PhoneIncoming size={20} />}
      <div><strong>{call ? call.peer.name : group?.title || 'Group call'}</strong>
        <span>{video ? 'Video call' : 'Voice call'} {call ? 'incoming' : 'started'}</span></div>
      <Link to={'/admin/team-chat?room=' + encodeURIComponent(room)} onClick={() => setGroup(null)}>Open chat</Link>
      <button type="button" aria-label="Dismiss alert" onClick={() => {
        if (call) handlers.dismiss(call.id);
        setGroup(null);
      }}><X size={18} /></button>
    </aside>}
  </ChatAlertContext.Provider>;
}
