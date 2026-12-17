import { useEffect, useRef, useState } from 'react';

export function useSupportData(request, path, refresh) {
  const [result, setResult] = useState(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request(path, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setResult({ path, data });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ path, error: error.message || 'Could not load support data.' });
    });
    return () => controller.abort();
  }, [path, request, refresh, reload]);
  function retry() { setResult(null); setReload(n => n + 1); }
  return { ...(result?.path === path && result), retry };
}

export function useSupportSubmit(request, onSuccess) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saving = useRef(null);
  useEffect(() => () => saving.current?.abort(), []);
  async function submit(path, body, confirmation) {
    if (saving.current) return;
    const controller = new AbortController();
    saving.current = controller;
    setError(''); setBusy(true);
    try {
      await request(path, { method: 'POST', body, signal: controller.signal });
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError(reason.message || 'Could not save changes. Try again.');
        setBusy(false);
        saving.current = null;
      }
      return;
    }
    if (!controller.signal.aborted) onSuccess(confirmation);
  }
  return { busy, error, setError, submit };
}
