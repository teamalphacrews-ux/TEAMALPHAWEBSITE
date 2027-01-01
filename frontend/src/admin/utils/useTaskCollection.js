import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { operationAPI, operationAuth, operationError } from '../components/operations/operationsUtils';

// Each collection can load and retry independently inside a single workspace.
export default function useTaskCollection(path, failureMessage, tabReads = null, directEntry = false, verifyBeforeEdit = false, pendingPress) {
  // Cached task rows are display-only until this visit's first GET succeeds.
  const verify = Boolean(tabReads && verifyBeforeEdit);
  const recent = directEntry ? undefined : tabReads?.get(path);
  const [records, setRecords] = useState(recent ?? []);
  const [loading, setLoading] = useState(Boolean(path) && (!recent || verify));
  const [error, setError] = useState('');
  const activeRead = useRef(null);

  const requestRecords = useCallback(() => {
    if (!path) return;
    activeRead.current?.controller.abort();
    const read = { controller: new AbortController(), changes: [] };
    activeRead.current = read;
    const remember = tabReads?.begin(path);
    return axios.get(operationAPI + path, { ...operationAuth(), signal: read.controller.signal, timeout: 20000 })
      .then(async ({ data }) => {
        if (pendingPress?.current) await pendingPress.current;
        if (activeRead.current !== read) return;
        if (!Array.isArray(data)) throw new Error('Expected a list of records.');
        // A slow GET may have captured its snapshot before a local write succeeded.
        const rows = read.changes.reduce((rows, update) => update(rows), data);
        if (!read.changes.length) remember?.(rows);
        setRecords(rows);
        setError('');
      })
      .catch(failure => {
        if (activeRead.current !== read) return;
        if (verify || [401, 403].includes(failure.response?.status)) setRecords([]);
        setError(operationError(failure, failureMessage));
      })
      .finally(() => {
        if (activeRead.current === read) {
          activeRead.current = null;
          setLoading(false);
        }
      });
  }, [path, failureMessage, tabReads, verify, pendingPress]);

  const refresh = useCallback(() => {
    if (path) setLoading(true);
    return requestRecords();
  }, [path, requestRecords]);

  useEffect(() => {
    const defer = tabReads && !directEntry && !verify;
    const cancel = defer ? tabReads.revalidate(path, requestRecords) : undefined;
    if (!defer) requestRecords();
    return () => {
      cancel?.();
      activeRead.current?.controller.abort();
      activeRead.current = null;
    };
  }, [requestRecords, tabReads, path, directEntry, verify]);

  const applyChange = useCallback(update => {
    tabReads?.clear();
    activeRead.current?.changes.push(update);
    setRecords(update);
  }, [tabReads]);
  return { records, loading, error, refresh, applyChange };
}
