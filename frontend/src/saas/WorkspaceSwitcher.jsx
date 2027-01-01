import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Check, ChevronDown, Plus, Settings2, X } from 'lucide-react';
import StudioProductBrand from '../components/StudioProductBrand';
import { useAuth } from '../context/AuthContext';
import { openWorkspaceSession, roleLabel, saasRequest, workspaceId } from './api';
import './saas.css';

export default function WorkspaceSwitcher({ compact = false, inline = false, onNavigate }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false), [workspaces, setWorkspaces] = useState([]), [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [creating, setCreating] = useState(false), [studioName, setStudioName] = useState('');
  const [freeAvailable, setFreeAvailable] = useState(false);
  const [freePlan, chooseFree] = useState(false);
  const panel = useRef(null), trigger = useRef(null), controller = useRef(null); const active = user?.workspace;
  useEffect(() => { if (!open) return; const close = event => { if (!panel.current?.contains(event.target) && !busy) setOpen(false); }; const escape = event => { if (event.key === 'Escape' && !busy) { setOpen(false); trigger.current?.focus(); } }; document.addEventListener('pointerdown', close); document.addEventListener('keydown', escape); return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape); }; }, [open, busy]);
  useEffect(() => () => controller.current?.abort(), []);
  // In the phone menu the picker expands in the scrollable list, below its trigger.
  useLayoutEffect(() => {
    if (inline && open) panel.current?.scrollIntoView({ block: 'nearest' });
  }, [inline, open, loading, creating]);
  if (!active) return null;
  const closeWithKeyboard = event => {
    if (event.key !== 'Escape' || !open) return;
    event.stopPropagation();
    if (!busy) {
      setOpen(false);
      trigger.current?.focus();
    }
  };
  const load = async () => { controller.current?.abort(); const next = new AbortController(); controller.current = next; setLoading(true); setError(''); try { const result = await saasRequest('/workspaces', { signal: next.signal }); if (next.signal.aborted) return; setFreeAvailable(result.freePlanAvailable === true); setWorkspaces(Array.isArray(result.workspaces) ? result.workspaces : []); } catch (failure) { if (failure.name !== 'AbortError') setError(failure.message); } finally { if (!next.signal.aborted) setLoading(false); } };
  const toggle = () => { if (busy) return; if (!open) { setCreating(false); setStudioName(''); setFreeAvailable(false); chooseFree(false); load(); } setOpen(previous => !previous); };
  const switchStudio = async id => { if (busy || id === workspaceId(active)) return; setBusy(true); setError(''); try { await openWorkspaceSession(await saasRequest('/workspaces/' + encodeURIComponent(id) + '/switch', { method: 'POST' })); } catch (failure) { setError(failure.message); setBusy(false); } };
  const createStudio = async event => { event.preventDefault(); if (busy) return; setBusy(true); setError(''); try { await openWorkspaceSession(await saasRequest('/workspaces', { method: 'POST', body: { studioName: studioName.trim(), ...(freePlan && freeAvailable && { freePlan: true }) } })); } catch (failure) { setError(failure.message); setBusy(false); } };
  return <div className={'saas-switcher' + (compact ? ' is-compact' : '')} ref={panel} onKeyDown={closeWithKeyboard}><button ref={trigger} type="button" className="saas-switcher-trigger" onClick={toggle} aria-label={'Switch studio. Current studio: ' + active.name} aria-expanded={open} aria-controls="saas-workspace-picker" title={compact ? active.name : undefined}><span className="saas-switcher-icon"><StudioProductBrand compact /></span><span className="saas-switcher-name"><strong>{active.name}</strong><small>{roleLabel(user.workspaceRole)} · Studio X OS</small></span><ChevronDown size={14} /></button>{open && <section className="saas-switcher-panel" id="saas-workspace-picker" aria-label="Choose a studio"><header><span>Your studios</span><button type="button" className="studio-icon-button" aria-label="Close studio picker" onClick={() => { setOpen(false); trigger.current?.focus(); }} disabled={busy}><X size={15} /></button></header>{error && <div className="saas-inline-error" role="alert">{error}<button type="button" onClick={load} disabled={busy}>Retry</button></div>}{loading ? <p className="saas-switcher-status" role="status">Loading your studios…</p> : <div className="saas-switcher-list">{workspaces.map(studio => <button type="button" className={workspaceId(studio) === workspaceId(active) ? 'is-selected' : ''} key={workspaceId(studio)} onClick={() => switchStudio(workspaceId(studio))} disabled={busy} aria-current={workspaceId(studio) === workspaceId(active) ? 'true' : undefined}><Building2 size={17} /><span><strong>{studio.name}</strong><small>{roleLabel(studio.role)}</small></span>{workspaceId(studio) === workspaceId(active) && <Check size={16} />}</button>)}</div>}<Link to="/admin/workspace" className="saas-switcher-manage" onClick={() => { setOpen(false); onNavigate?.(); }}><Settings2 size={15} />Manage this studio</Link>{creating ? <form className="saas-switcher-create" onSubmit={createStudio}><label className="studio-field">New studio name<input autoFocus className="studio-input" value={studioName} onChange={event => setStudioName(event.target.value)} required minLength={2} maxLength={120} disabled={busy} autoComplete="organization" /></label>
      {freeAvailable && <label className="saas-switcher-free">
        <span><input type="checkbox" checked={freePlan} disabled={busy} onChange={event => chooseFree(event.target.checked)} /> Start on Studio X Free</span>
        <small>One user, 60 enquiries and 20 projects per month. Smart Links included. Manual messages only. No expiry.</small>
        {!freePlan && <small>Leave unchecked to start a 14-day Starter trial.</small>}
      </label>}
      <div><button type="button" className="studio-button small" onClick={() => setCreating(false)} disabled={busy}>Cancel</button><button className="studio-button primary small" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create studio'}</button></div></form> : <button type="button" className="saas-switcher-add" onClick={() => { chooseFree(false); setCreating(true); }} disabled={busy || loading || Boolean(error)}><Plus size={15} />Create another studio</button>}{busy && <p className="saas-switcher-status" role="status">Opening your studio…</p>}</section>}</div>;
}
