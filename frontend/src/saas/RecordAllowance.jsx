import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { saasRequest, workspaceId } from './api';
import { moduleLimit, requestUpgrade } from './planAccess';
import './recordAllowance.css';

export function useRecordAllowance(workspace, revision = 0) {
  const { token } = useAuth();
  const id = workspaceId(workspace);
  const plan = workspace?.planId;
  const [state, setState] = useState(null);
  const pending = useRef(null);
  const current = state?.id === id && state.plan === plan && state.token === token ? state : null;
  const usage = current?.usage || null;
  const refresh = useCallback(async () => {
    if (!id) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const data = await saasRequest('/workspace/records', { signal: controller.signal, expectedToken: token });
      if (controller.signal.aborted) return;
      setState({ id, plan, token, usage: data });
      return data;
    } catch {
      if (controller.signal.aborted) return;
      setState({ id, plan, token, error: 'Monthly usage is unavailable. Try again.' });
      return null;
    }
  }, [id, plan, token]);

  useEffect(() => {
    if (!id) return;
    let timer = window.setTimeout(refresh, 0);
    const onFocus = () => {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(refresh, 0);
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.clearTimeout(timer);
      pending.current?.abort();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [id, refresh, revision]);

  useEffect(() => {
    if (!usage?.resetsAt) return;
    const delay = Date.parse(usage.resetsAt) - Date.now();
    if (!Number.isFinite(delay)) return;
    // A month can exceed the browser timer limit. A slow client clock must
    // also never cause a tight polling loop.
    const timer = window.setTimeout(refresh, delay <= 0 ? 60_000 : Math.min(delay + 1000, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [refresh, usage]);
  return { usage, error: current?.error || '', refresh };
}

export function useRecordCreation(module, enabled, revision) {
  const { user } = useAuth();
  const { usage, refresh } = useRecordAllowance(enabled ? user?.workspace : null, revision);
  const used = usage?.used?.[module];
  const limit = moduleLimit(usage, module);
  const capped = Number.isInteger(limit) && Number.isInteger(used);
  const atLimit = capped && used >= limit;
  const resets = capped && new Date(usage.resetsAt).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'short', timeZone: usage.timeZone,
  });
  const meter = capped && <div className="sx-record-allowance" data-full={atLimit}>
    <span className="sx-record-track" aria-hidden="true"><i style={{ width: Math.min(100, used * 100 / limit) + '%' }} /></span>
    <span><strong>{used} of {limit}</strong> created this month</span>
    <span>Resets {resets}</span>
  </div>;

  // A plan change or a new month may have restored capacity. If the check
  // fails, let the server decide at save time instead of blocking the editor.
  const guard = action => !action || !atLimit ? action : async event => {
    event?.preventDefault?.();
    const latest = await refresh();
    if (latest === undefined) return; // Unmounted or superseded.
    const latestLimit = moduleLimit(latest, module);
    if (!Number.isInteger(latestLimit) || !(latest.used?.[module] >= latestLimit)) return action();
    requestUpgrade('records', { module, used: latest.used[module], resetsAt: latest.resetsAt, timeZone: latest.timeZone });
  };
  return { guard, atLimit, meter };
}
