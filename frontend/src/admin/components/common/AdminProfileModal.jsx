import { useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, Save, ShieldCheck, CircleUserRound, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { canAccessStudioPath } from '../../../utils/moduleAccess';
import { SAAS_RELEASE_ENABLED } from '../../../saas/release';
import { PlanEmblem } from '../../../saas/PlanEmblem';
import { signupPlanId } from '../../../saas/signupIntent';
import { roleLabel } from '../../../saas/workspaceValues';
import axios from 'axios';
import { useAuth } from '../../../context/AuthContext';
import useStudioDialog from '../studio/useStudioDialog';
import StudioPortalSurface from './StudioPortalSurface';

const API = import.meta.env.VITE_API_URL || '';
export default function AdminProfileModal({ profile, onClose, onSave }) {
  const displayName = [profile?.firstName, profile?.lastName].filter(Boolean).join(' ') || profile?.name || '';
  const [name, setName] = useState(displayName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const savingRef = useRef(false);
  const dialogRef = useStudioDialog(onClose, { canClose: !busy });
  const { logout } = useAuth();
  const hasAccount = SAAS_RELEASE_ENABLED && canAccessStudioPath(profile, '/admin/account');
  const planId = hasAccount && signupPlanId(profile.workspace?.planId);
  const initials = displayName.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase() || 'ST';
  const save = async event => {
    event.preventDefault();
    if (savingRef.current || !name.trim()) return;
    savingRef.current = true; setBusy(true); setError('');
    try {
      const result = await axios.put(API + '/api/auth/profile', { name: name.trim() }, { headers: { Authorization: 'Bearer ' + localStorage.getItem('token') } });
      onSave(result.data);
    } catch (err) { setError(err.response?.data?.msg || err.response?.data?.error || 'Could not update your profile. Please try again.'); }
    finally { savingRef.current = false; setBusy(false); }
  };
  return createPortal(<StudioPortalSurface className="studio-modal-overlay" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="studio-modal" role="dialog" aria-modal="true" aria-labelledby="studio-profile-heading" ref={dialogRef} style={{ maxWidth: 460 }}>
      <div className="studio-modal-header"><h2 id="studio-profile-heading">Your profile</h2><button className="studio-icon-button" onClick={onClose} disabled={busy} aria-label="Close profile"><X size={18} /></button></div>
      <form onSubmit={save}>
        {error && <div className="studio-error" role="alert">{error}</div>}
        {planId && <div className="sx-profile-plan" data-tier={planId}>
          <span className="sx-profile-avatar" aria-hidden="true">{initials}</span>
          <div>
            <strong>{displayName}</strong>
            <span className="studio-muted">{profile.email}</span>
            <div className="sx-profile-role">
              <PlanEmblem planId={planId} />
              <span className="studio-muted">{roleLabel(profile.workspaceRole)}</span>
            </div>
          </div>
        </div>}
        {!planId && <p className="studio-muted studio-profile-identity"><ShieldCheck size={15} />{hasAccount ? roleLabel(profile.workspaceRole) : 'Studio administrator'} <span style={{ marginLeft: 'auto' }}>{profile?.email}</span></p>}
        {hasAccount && !busy && <Link className="studio-button sx-profile-details" onClick={onClose}
          to={canAccessStudioPath(profile, '/admin/settings') ? '/admin/settings?section=account' : '/admin/account'}>
          <CircleUserRound size={16} aria-hidden="true" />Account details<ChevronRight size={16} aria-hidden="true" />
        </Link>}
        <label className="studio-field">Display name<input className="studio-input" value={name} onChange={event => setName(event.target.value)} autoComplete="name" maxLength={100} required data-autofocus /></label>
        <div className="studio-modal-footer"><button className="studio-button" type="button" onClick={logout}>Sign out</button><button className="studio-button primary" disabled={busy}><Save size={14} />{busy ? 'Saving…' : 'Save profile'}</button></div>
      </form>
    </section>
  </StudioPortalSurface>, document.body);
}
