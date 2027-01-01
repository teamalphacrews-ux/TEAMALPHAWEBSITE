import { createContext, useLayoutEffect, useMemo } from 'react';
import axios from 'axios';
import { useAuth } from '../../context/AuthContext';
import { isIOSWorkspace } from '../components/common/workspaceMotion';
import { createTabReads, watchTabReads } from './tabReads';

export const TabReads = createContext(null);

export function useTabReads(pathname) {
  const tab = /^\/admin(?:\/(?:studio-projects|post-production))?\/?$/.test(pathname);
  const { user, token, loading, sessionError } = useAuth();
  const reads = useMemo(() => {
    if (!tab || !isIOSWorkspace() || !user || !token || loading || sessionError) return null;
    return createTabReads();
  }, [tab, user, token, loading, sessionError]);
  useLayoutEffect(() => {
    if (reads) return watchTabReads(reads, axios, document, window);
  }, [reads]);
  return reads;
}
