import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import { saasRequest, workspaceId } from '../../../saas/api';
import { supportContext } from './supportContext';
import { SupportContext } from './useSupport';
import SupportPanel from './SupportPanel';
import usePlatformUpdates from './usePlatformUpdates';

export default function SupportProvider({ children, setupTheme, language }) {
  const { user, token } = useAuth();
  const { pathname } = useLocation();
  const updates = usePlatformUpdates(setupTheme ? null : user, token);
  const studio = workspaceId(user?.workspace);
  const scope = IS_COMMERCIAL_DEPLOYMENT && token && user?.accountId && studio && !user.isPreview
    ? [studio, user.accountId, user.workspaceRole, user.workspaceDataVersion].join('/') : '';
  const [config, setConfig] = useState(null);
  const [panel, setPanel] = useState(null);
  const enabled = Boolean(scope && config?.enabled && config.scope === scope && config.token === token);
  useEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    const check = async () => {
      if (document.hidden) return;
      try {
        const result = await saasRequest('/help/config', { expectedToken: token, signal: controller.signal });
        if (!controller.signal.aborted) setConfig({ enabled: result.enabled === true, scope, token });
      } catch { /* Preserve existing help on older servers and retry on return. */ }
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => { controller.abort(); document.removeEventListener('visibilitychange', check); };
  }, [scope, token]);
  const open = useCallback(({ tab = 'ask', context } = {}) => {
    if (enabled) setPanel({ tab, context: { ...supportContext(pathname, context, import.meta.env.VITE_APP_VERSION), language: language || document.documentElement.lang?.split('-')[0] }, scope, token, pathname });
  }, [enabled, pathname, scope, token, language]);
  const value = { enabled, open, updates };
  // A session or workspace change must discard every in-memory conversation and draft.
  if (panel && (!enabled || panel.scope !== scope || panel.token !== token || panel.pathname !== pathname)) setPanel(null);
  return <>
    <SupportContext.Provider value={value}>{children}</SupportContext.Provider>
    {panel && enabled && <SupportPanel setupTheme={setupTheme} initialTab={panel.tab} token={token} context={panel.context} markTicketsRead={updates.markTicketsRead} onClose={() => setPanel(null)} />}
  </>;
}
