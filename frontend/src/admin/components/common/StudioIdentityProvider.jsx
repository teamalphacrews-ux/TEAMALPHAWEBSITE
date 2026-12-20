import { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../../../context/AuthContext';
import { workspaceId } from '../../../saas/workspaceValues';
import API from '../../../utils/apiConfig';
import { StudioIdentityContext } from '../../../utils/studioIdentity';

export default function StudioIdentityProvider({ children }) {
  const { token, user } = useAuth();
  const workspace = workspaceId(user?.workspace);
  const version = user?.workspaceDataVersion;
  const scope = useMemo(() => ({ token, workspace, version }), [token, workspace, version]);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!scope.token) return;
    let pending;
    const load = async () => {
      if (pending) return;
      const request = new AbortController();
      pending = request;
      try {
        const { data } = await axios.get(API + '/api/studio/settings', {
          signal: request.signal,
          headers: { Authorization: 'Bearer ' + scope.token },
        });
        if (!request.signal.aborted) setResult({ scope, identity: data });
      } catch {
        if (!request.signal.aborted) setResult(previous => previous?.scope === scope ? previous : { scope, identity: null });
      } finally {
        if (pending === request) pending = undefined;
      }
    };
    const changed = event => {
      pending?.abort();
      pending = undefined;
      setResult({ scope, identity: event.detail });
    };
    const visible = () => { if (!document.hidden) load(); };
    load();
    window.addEventListener('studio-settings-updated', changed);
    document.addEventListener('visibilitychange', visible);
    return () => {
      pending?.abort();
      window.removeEventListener('studio-settings-updated', changed);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [scope]);

  const current = result?.scope === scope ? result : null;
  const value = useMemo(() => ({ identity: current?.identity, loading: Boolean(token && !current) }), [current, token]);
  return <StudioIdentityContext.Provider value={value}>{children}</StudioIdentityContext.Provider>;
}
