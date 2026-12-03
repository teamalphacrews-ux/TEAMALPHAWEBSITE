import { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw, ShieldCheck, LogOut } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import API_BASE_URL from '../../../utils/apiConfig';
import { captureWorkspaceContext, saveNativeWorkspaceFile } from '../../../native/nativeCapabilities';
import { SettingsGroup } from './SettingsDisclosures';
import StudioButton from '../common/StudioButton';
import StudioSelect from '../common/StudioSelect';
import { OperationsModal } from '../operations/OperationsUI';
import WorkspaceBackupPanel from './WorkspaceBackupPanel';
import './securityRecovery.css';

const endpoint = API_BASE_URL + '/api/studio/security';
function date(value) {
  const parsed = value ? new Date(value) : null;
  return parsed && Number.isFinite(parsed.getTime()) ? parsed.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}

function SecurityStatus({ title, children }) {
  return <div className="security-status">
    <ShieldCheck size={21} aria-hidden="true" />
    <div><strong>{title}</strong><p>{children}</p></div>
  </div>;
}

function SecurityRecordList({ rows, error, loading, empty, children }) {
  if (!rows) return error ? null : <p className="studio-muted" role="status">{loading}</p>;
  if (!rows.length) return <p className="studio-muted">{empty}</p>;
  return <ul className="security-session-list" role="list">{rows.map(children)}</ul>;
}
const permissionLabels = { discounts: 'Apply discounts', deletion: 'Delete business records', exports: 'Export studio records', invoiceIssue: 'Issue invoices' };
export default function SecurityRecoveryPanel({ mode = 'security', settings = {}, onChange }) {
  const { token, logout, user } = useAuth();
  const preview = user?.isPreview === true;
  const [access, setAccess] = useState(null);
  const [sessions, setSessions] = useState(null);
  const [backups, setBackups] = useState(null);
  const [trash, setTrash] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [restore, setRestore] = useState(null);
  const [confirmation, setConfirmation] = useState('');
  const request = useCallback(async (path, method = 'GET', body) => {
    const response = await fetch(endpoint + path, { method, headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || result.msg || 'Unable to complete this action.');
    if (path === '/access' && typeof result?.owner !== 'boolean') throw new Error('Account permissions could not be verified. Please try again.');
    return result;
  }, [token]);
  const loadControls = useCallback(async (result, isActive = () => true) => {
    if (!isActive()) return;
    setAccess(result);
    if (mode === 'security') {
      const rows = await request('/sessions');
      if (!Array.isArray(rows)) throw new Error('Active sessions could not be loaded.');
      if (isActive()) setSessions(rows);
    } else if (result.owner) {
      const [history, recovery] = await Promise.all([
        mode === 'backups' ? request('/backups') : null,
        request('/recovery'),
      ]);
      if (!Array.isArray(recovery)) throw new Error('The Recovery bin could not be loaded.');
      if (mode === 'backups' && !Array.isArray(history?.backups)) throw new Error('Snapshots could not be loaded.');
      if (isActive()) {
        if (history) setBackups(history.backups);
        setTrash(recovery);
      }
    }
  }, [mode, request]);
  useEffect(() => {
    if (preview) return;
    let active = true;
    request('/access').then(result => loadControls(result, () => active))
      .catch(failure => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [loadControls, request, preview]);
  const load = async () => loadControls(await request('/access'));
  const run = async action => { if (busy) return; setBusy(true); setError(''); setNotice(''); try { await action(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  const security = settings.security || {}, backupSettings = settings.backups || {};
  const owner = access?.owner === true;
  const restorePhrase = restore?.type === 'backup' ? 'RESTORE MISSING RECORDS' : 'RESTORE RECORD';
  const download = async id => {
    const workspaceContext = captureWorkspaceContext();
    const response = await fetch(`${endpoint}/backups/${id}/download`, { headers: { Authorization: 'Bearer ' + token } });
    if (!response.ok) { const result = await response.json(); throw new Error(result.error || 'Download failed.'); }
    const blob = await response.blob(), filename = `teamalpha-records-${id}.json`;
    if (await saveNativeWorkspaceFile(blob, filename, workspaceContext)) return;
    const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = filename; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const openRestore = (event, type, id) => {
    event.currentTarget.focus({ preventScroll: true });
    setError('');
    setConfirmation('');
    setRestore({ type, id });
  };
  const closeRestore = () => {
    setRestore(null);
    setError('');
  };
  const errorBanner = error && <div className="studio-error security-error" role="alert">
    <span>{error}</span>
    {(!access || (mode === 'security' ? !sessions : !trash)) &&
      <StudioButton type="button" size="sm" icon={RefreshCw} loading={busy} onClick={() => run(load)}>Retry</StudioButton>}
  </div>;
  if (preview && mode === 'recovery') return <SettingsGroup title="Recovery bin" description="Restore deleted records within their retention period.">
    <p className="studio-muted security-recovery-message">Open your studio workspace to review and restore deleted records.</p>
  </SettingsGroup>;
  if (preview) return mode === 'backups' ? <WorkspaceBackupPanel /> : <SecurityStatus title="Sample workspace">
    Sign in to your studio to manage your devices and security policy.
  </SecurityStatus>;
  if (!access) return <div className="security-recovery-panel">
    {errorBanner || <p className="studio-muted" role="status">Checking account permissions…</p>}
  </div>;
  return <div className="security-recovery-panel">
    {!restore && errorBanner}
    {notice && <p className="studio-muted" role="status">{notice}</p>}
    {mode === 'security' ? <>
      <SettingsGroup defaultOpen title="Security policy" description="Session timeouts and administrator permissions.">
        {!owner && <p className="studio-muted">Only the studio owner can change this policy. You can manage your own sessions below.</p>}
        <div className="studio-form-grid">
          <label className="studio-field">Sign out after inactivity (minutes)<input className="studio-input" type="number" min="5" max="1440" value={security.idleTimeoutMinutes ?? 60} disabled={!owner} onChange={e => onChange('security', 'idleTimeoutMinutes', Number(e.target.value))} /></label>
          <label className="studio-field">Maximum session length (hours)<input className="studio-input" type="number" min="1" max="168" value={security.absoluteSessionHours ?? 24} disabled={!owner} onChange={e => onChange('security', 'absoluteSessionHours', Number(e.target.value))} /></label>
          {Object.entries(permissionLabels).map(([key, label]) => <label className="studio-field" key={key}>{label}<StudioSelect title={label} className="studio-input" value={security.permissions?.[key] || 'all_admins'} disabled={!owner} onChange={e => onChange('security', 'permissions', { ...security.permissions, [key]: e.target.value })}><option value="all_admins">All administrators</option><option value="owner_only">Studio owner only</option></StudioSelect></label>)}
        </div><p className="studio-muted">Background synchronization does not count as user activity. Policy changes apply to existing sessions on their next request.</p>
        </SettingsGroup>
      <SettingsGroup title="Active sessions" description="Review your signed-in devices and end sessions.">
        <div className="settings-session-toolbar">
          {sessions?.length > 0 && <p className="studio-muted">{sessions.length} active {sessions.length === 1 ? 'session' : 'sessions'}</p>}
          <StudioButton type="button" variant="outline" size="sm" icon={RefreshCw} loading={busy} onClick={() => run(load)}>Refresh sessions</StudioButton>
        </div>
        <SecurityRecordList rows={sessions} error={error} loading="Loading active sessions…" empty="No active sessions to display.">
          {row => <li key={row.id}>
            <div className="security-record-detail">
              <strong>{row.current ? 'This browser' : 'Another browser'}</strong>
              {row.userAgent && <small>{row.userAgent}</small>}
              <small>Signed in <time dateTime={row.createdAt}>{date(row.createdAt)}</time></small>
              <small>Last active <time dateTime={row.lastSeenAt}>{date(row.lastSeenAt)}</time></small>
            </div>
            <StudioButton type="button" variant="outline" size="sm" disabled={busy} onClick={() => run(async () => {
              await request('/sessions/' + row.id, 'DELETE');
              if (row.current) logout();
              else await load();
            })}>{row.current ? 'Sign out' : 'Revoke session'}</StudioButton>
          </li>}
        </SecurityRecordList>
        <div className="security-actions">
          <StudioButton type="button" variant="destructive" size="sm" icon={LogOut} disabled={busy || !sessions?.length} onClick={() => {
            if (window.confirm('Sign out of Studio OS on every device, including this browser?')) {
              return run(async () => {
                await request('/sessions/revoke-all', 'POST', { includeCurrent: true });
                logout();
              });
            }
          }}>Sign out everywhere</StudioButton>
        </div>
      </SettingsGroup>
    </> : <>
      {!owner ? <SecurityStatus title="Studio owner access">Only the studio owner can download or restore studio records.</SecurityStatus> : <>
        {mode === 'backups' && <>
        <WorkspaceBackupPanel />
        <SettingsGroup title="Record snapshot schedule" description="Existing automatic records-only snapshots and retention.">
          <div className="studio-form-grid"><label className="studio-field">Scheduled backups<StudioSelect title="Scheduled backups" className="studio-input" value={backupSettings.enabled ? 'on' : 'off'} onChange={e => onChange('backups', 'enabled', e.target.value === 'on')}><option value="off">Off</option><option value="on">On</option></StudioSelect></label><label className="studio-field">Frequency<StudioSelect title="Backup frequency" className="studio-input" value={backupSettings.frequency || 'daily'} onChange={e => onChange('backups', 'frequency', e.target.value)}><option value="daily">Daily</option><option value="weekly">Weekly</option></StudioSelect></label><label className="studio-field">Retention (days)<input className="studio-input" type="number" min="1" max="365" value={backupSettings.retentionDays ?? 30} onChange={e => onChange('backups', 'retentionDays', Number(e.target.value))} /></label></div>
          <p className="studio-muted">Up to 30 snapshots, 8 MB and 5,000 records each. Includes studio settings, business records and media metadata; excludes photo/video files, accounts, passwords, OAuth connections and protected galleries. Keep the server recovery key safe. Downloads contain private business data.</p><p className="studio-muted">Scheduled jobs run when the server is awake and catch up once after downtime.</p>
          <div className="security-actions"><StudioButton type="button" variant="outline" size="sm" loading={busy} onClick={() => run(async () => { await request('/backups', 'POST', {}); await load(); setNotice('Encrypted backup created.'); })}>Create backup now</StudioButton></div>
        </SettingsGroup>
        <SettingsGroup title="Record snapshot history" description="Earlier snapshots cover studio records only.">
          <SecurityRecordList rows={backups} error={error} loading="Loading snapshots…" empty="No snapshots yet.">
            {row => <li key={row._id}>
              <div className="security-record-detail">
                <strong><time dateTime={row.createdAt}>{date(row.createdAt)}</time></strong>
                <small>{row.kind} · {Object.values(row.counts || {}).reduce((sum, count) => sum + count, 0)} records</small>
                <small>Expires <time dateTime={row.expiresAt}>{date(row.expiresAt)}</time></small>
              </div>
              <div className="security-actions">
                <StudioButton type="button" variant="outline" size="sm" icon={Download} disabled={busy} onClick={() => run(() => download(row._id))}>Download</StudioButton>
                <StudioButton type="button" variant="outline" size="sm" disabled={busy} onClick={event => openRestore(event, 'backup', row._id)}>Restore missing records</StudioButton>
              </div>
            </li>}
          </SecurityRecordList>
        </SettingsGroup>
        </>}
        <SettingsGroup defaultOpen={mode === 'recovery'} title="Recovery bin" description="Restore deleted records within their retention period.">
          <SecurityRecordList rows={trash} error={error} loading="Loading deleted records…" empty="No deleted records to recover.">
            {row => <li key={row._id}>
              <div className="security-record-detail">
                <strong>{row.label || row.model}</strong>
                {row.label && <small>{row.model}</small>}
                <small>Deleted <time dateTime={row.createdAt}>{date(row.createdAt)}</time></small>
                <small>Expires <time dateTime={row.expiresAt}>{date(row.expiresAt)}</time></small>
              </div>
              <StudioButton type="button" variant="outline" size="sm" disabled={busy} onClick={event => openRestore(event, 'record', row._id)}>Restore</StudioButton>
            </li>}
          </SecurityRecordList>
        </SettingsGroup>
        {restore && <OperationsModal
          className="security-restore-dialog"
          title="Review restore"
          description="Restored documents need new client links and reminders. Existing records are preserved."
          onClose={closeRestore}
          busy={busy}
          footer={<>
            <StudioButton type="button" variant="outline" disabled={busy} onClick={closeRestore}>Cancel</StudioButton>
            <StudioButton type="button" variant="primary" loading={busy} disabled={confirmation !== restorePhrase} onClick={() => run(async () => {
              const result = await request((restore.type === 'backup' ? '/backups/' : '/recovery/') + restore.id + '/restore', 'POST', { confirmation });
              setRestore(null);
              await load();
              setNotice(`Restored ${result.inserted} missing records. Kept ${result.skipped} existing records.`);
            })}>Confirm restore</StudioButton>
          </>}
        >
          {error && <p className="studio-error" role="alert">{error}</p>}
          <label className="studio-field">Type {restorePhrase}
            <input className="studio-input" value={confirmation} onChange={e => setConfirmation(e.target.value)} autoComplete="off" disabled={busy} />
          </label>
        </OperationsModal>}
      </>}
    </>}
  </div>;
}
