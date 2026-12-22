import axios from 'axios';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ChatAlertContext } from './chatAlertContext';
import { operationAPI, operationAuth } from '../operations/operationsUtils';
import { watchChatUpdates } from './chatUpdates.js';

export const failureText = error => error?.response?.data?.error || error?.response?.data?.msg ||
  'Couldn’t reach Team chat. Check your connection and try again.';

export async function chatRequest(method, path, { data, params, signal, responseType } = {}) {
  const response = await axios({ method, url: operationAPI + '/api/team-chat' + path,
    ...operationAuth(), data, params, signal, responseType,
    timeout: data instanceof FormData || responseType === 'blob' ? 90000 : 15000 });
  return response.data;
}

// A wake hint carries no conversation data. Use the current selection and
// the same authorized request as a manual or periodic refresh.
export function useConversation(room, q, filter, cursor, releaseRoom) {
  const alerts = useContext(ChatAlertContext);
  const [view, setView] = useState(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  const { before, after } = cursor;
  const selection = JSON.stringify([room, q, filter, before, after]);
  const change = useRef(0);
  const incoming = useRef(null);
  useEffect(() => watchChatUpdates(chatRequest, () => incoming.current?.()), []);
  useEffect(() => {
    const generation = ++change.current;
    const controller = new AbortController();
    let running = false;
    let queued = false;
    let timer;
    const load = async () => {
      if (document.hidden || controller.signal.aborted) return;
      if (running) {
        queued = true;
        return;
      }
      queued = false;
      running = true;
      clearTimeout(timer);
      let delay = 3500;
      try {
        const data = await chatRequest('get', '', { signal: controller.signal, params: { room, q, filter, before, after } });
        if (generation !== change.current || controller.signal.aborted) return;
        if (!data.room) releaseRoom();
        alerts?.receive(data);
        setView({ ...data, selection });
        setError('');
      } catch (err) {
        if (generation !== change.current || controller.signal.aborted) return;
        alerts?.pause();
        setError(failureText(err));
        if ([401, 403, 404].includes(err.response?.status)) {
          releaseRoom();
          setView(null);
          return;
        }
        delay = 12000;
      } finally {
        running = false;
      }
      if (!controller.signal.aborted) timer = setTimeout(load, queued ? 0 : delay);
    };
    incoming.current = load;
    load();
    document.addEventListener('visibilitychange', load);
    window.addEventListener('online', load);
    return () => {
      incoming.current = null;
      clearTimeout(timer);
      controller.abort();
      document.removeEventListener('visibilitychange', load);
      window.removeEventListener('online', load);
    };
  }, [room, q, filter, revision, selection, before, after, releaseRoom, alerts]);
  function forgetHistory() {
    // A response already in flight must not put cleared messages back on screen,
    // even if the next request fails. Drafts stay in the separate workspace map.
    change.current++;
    setView(null);
    setError('');
    refresh();
  }
  return { view, current: view?.selection === selection, error, refresh, forgetHistory };
}
