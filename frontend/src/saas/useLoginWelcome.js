import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { SAAS_RELEASE_ENABLED } from './release';
import { queueLoginWelcome, readLoginWelcome } from './loginWelcome';

// Both landing pages mount after session verification. Consume the marker only
// after React commits the page, so a suspended or repeated render can't lose it.
export function useLoginWelcome() {
  const { user, sessionError } = useAuth();
  const [message] = useState(() => SAAS_RELEASE_ENABLED && !sessionError && readLoginWelcome(user));
  useEffect(() => {
    if (SAAS_RELEASE_ENABLED) queueLoginWelcome(null);
  }, []);
  return message ? '👋\u00a0' + message : '';
}
