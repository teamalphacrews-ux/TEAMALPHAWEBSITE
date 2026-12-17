import { useCallback, useEffect, useState } from 'react';
import { saasRequest } from '../../../saas/api';
import { workspaceId } from '../../../saas/workspaceValues';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';

// Only the most recently viewed publication time is retained, never a message or ticket.
function lastRead(key) {
  try { return Number(sessionStorage.getItem(key)) || 0; } catch { return 0; }
}

export default function usePlatformUpdates(user, token) {
  const enabled = IS_COMMERCIAL_DEPLOYMENT && token && user?.accountId && workspaceId(user.workspace) && !user.isPreview;
  const scope = enabled ? 'studio-updates/' + user.accountId + '/' + workspaceId(user.workspace) : '';
  const [marker, setMarker] = useState(null);

  useEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    let checking = false;
    const check = async () => {
      if (checking || document.hidden) return;
      checking = true;
      try {
        const { bulletins, ticketUpdateAt } = await saasRequest('/help/bulletins?page=1', { expectedToken: token, signal: controller.signal });
        if (controller.signal.aborted) return;
        const latest = Date.parse(bulletins[0]?.createdAt) || 0;
        setMarker(previous => ({
          scope, latest, latestReply: Date.parse(ticketUpdateAt) || 0,
          read: previous?.scope === scope ? previous.read : lastRead(scope),
          ticketsRead: previous?.scope === scope ? previous.ticketsRead : lastRead(scope + '/tickets'),
        }));
      } catch { /* A background check must never interrupt workspace use. The panel provides retry. */ }
      finally { checking = false; }
    };
    check();
    const id = setInterval(check, 180000);
    document.addEventListener('visibilitychange', check);
    return () => {
      controller.abort();
      clearInterval(id);
      document.removeEventListener('visibilitychange', check);
    };
  }, [scope, token]);

  const markRead = useCallback(time => {
    const read = Date.parse(time);
    if (!read || !scope) return;
    try { sessionStorage.setItem(scope, String(read)); } catch { /* Current session only. */ }
    setMarker(previous => previous?.scope === scope ? { ...previous, read } : { scope, latest: read, read });
  }, [scope]);

  const markTicketsRead = useCallback(time => {
    const read = Date.parse(time);
    if (!read || !scope) return;
    try { sessionStorage.setItem(scope + '/tickets', String(read)); } catch { /* Current session only. */ }
    setMarker(previous => previous?.scope === scope ? { ...previous, ticketsRead: read } : previous);
  }, [scope]);

  const current = Boolean(scope && marker?.scope === scope);
  return {
    scope, markRead, markTicketsRead,
    hasUpdates: current && marker.latest > marker.read,
    hasTicketUpdates: current && marker.latestReply > (marker.ticketsRead || 0),
  };
}
