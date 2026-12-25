import { lazy, Suspense, useCallback, useLayoutEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import { workspaceId } from '../../saas/workspaceValues';
import { FocusPanelContext, mountFocusSession } from './focusSession';
import { siteBlocker } from './focusBlocker';

const FocusPanel = lazy(() => import('./FocusPanel'));

export default function FocusProvider({ children }) {
  const { user } = useAuth();
  const scope = [user?._id || user?.id || user?.email, workspaceId(user?.workspace)].join(':');
  const [dialog, setDialog] = useState(null);
  const open = useCallback((event, page = 'timer') => {
    event.currentTarget.focus({ preventScroll: true });
    setDialog(page);
  }, []);
  useLayoutEffect(() => mountFocusSession(scope, run => {
    if (run.blockSites) void siteBlocker('stop', run);
    toast.success('Focus complete. Studio alerts are back on.', { id: 'sx-focus-ended' });
  }), [scope]);

  return <FocusPanelContext.Provider value={open}>
    {children}
    {dialog && <Suspense fallback={null}>
      <FocusPanel key={scope} initialPage={dialog} close={() => setDialog(null)} />
    </Suspense>}
  </FocusPanelContext.Provider>;
}
