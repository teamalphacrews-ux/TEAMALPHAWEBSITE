import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { operationAPI, operationAuth, operationError } from '../components/operations/operationsUtils';

// Each collection can load and retry independently inside a single workspace.
export default function useTaskCollection(path, failureMessage) {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(Boolean(path));
  const [error, setError] = useState('');
  const activeRead = useRef(null);

  const requestRecords = useCallback(() => {
    if (!path) return;
    activeRead.current?.controller.abort();
    const read = { controller: new AbortController(), changes: [] };
    activeRead.current = read;
    return axios.get(operationAPI + path, { ...operationAuth(), signal: read.controller.signal, timeout: 20000 })
      .then(({ data }) => {
        if (activeRead.current !== read) return;
        if (!Array.isArray(data)) throw new Error('Expected a list of records.');
        // A slow GET may have captured its snapshot before a local write succeeded.
        setRecords(read.changes.reduce((rows, update) => update(rows), data));
        setError('');
      })
      .catch(failure => {
        if (activeRead.current === read) setError(operationError(failure, failureMessage));
      })
      .finally(() => {
        if (activeRead.current === read) {
          activeRead.current = null;
          setLoading(false);
        }
      });
  }, [path, failureMessage]);

  const refresh = useCallback(() => {
    if (path) setLoading(true);
    return requestRecords();
  }, [path, requestRecords]);

  useEffect(() => {
    requestRecords();
    return () => {
      activeRead.current?.controller.abort();
      activeRead.current = null;
    };
  }, [requestRecords]);

  const applyChange = useCallback(update => {
    activeRead.current?.changes.push(update);
    setRecords(update);
  }, []);
  return { records, loading, error, refresh, applyChange };
}
