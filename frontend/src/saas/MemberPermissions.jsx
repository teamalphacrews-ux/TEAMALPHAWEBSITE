import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { WorkspaceDialog } from '../admin/components/operations/WorkspaceUI';
import { STUDIO_MODULE_GROUPS } from '../utils/moduleAccess';
import { saasRequest } from './api';
import { PlanLock } from './PlanLock';
import { hasFeature } from './planAccess';

function PermissionDialog({ path, name, onClose }) {
  const [options, setOptions] = useState(null);
  const [access, setAccess] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    saasRequest(path, { signal: controller.signal }).then(({ modules, moduleAccess }) => {
      if (!Array.isArray(modules) || (moduleAccess !== null && !Array.isArray(moduleAccess)))
        throw new Error('Could not verify this member’s access.');
      setOptions(modules);
      setAccess(moduleAccess);
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [path]);

  const save = async event => {
    event.preventDefault();
    if (saving || !options) return;
    setSaving(true);
    setError('');
    try {
      await saasRequest(path, { method: 'PATCH', body: { moduleAccess: access } });
      toast.success('Member permissions saved');
      onClose();
    } catch (err) { setError(err.message); setSaving(false); }
  };
  return <WorkspaceDialog title={'Permissions for ' + name} onClose={onClose} onSubmit={save}
    busy={saving} error={error} footer={!options && <button type="button" className="studio-button" onClick={onClose}>Close</button>}>
    {options ? <div className="sx-member-options">
      <p>The member’s role still applies. Changing access signs them out on all devices.</p>
      <label><input type="checkbox" checked={access !== null} onChange={e => setAccess(e.target.checked ? options : null)} />Limit access to selected modules</label>
      {access !== null && <>
        <p>Only the selected modules are available. Some tools that combine data across modules will be unavailable.</p>
        {access.includes('teamChat') && <p>Members see shared channels and their own direct messages in Team chat. Project discussions also require Projects &amp; orders.</p>}
        {STUDIO_MODULE_GROUPS.map(group => {
          const available = group.modules.filter(([id]) => options.includes(id));
          if (!available.length) return null;
          return <fieldset key={group.label}><legend>{group.label}</legend>
            {available.map(([id, label]) => <label key={id}><input type="checkbox" checked={access.includes(id)}
              onChange={e => setAccess(e.target.checked ? [...access, id] : access.filter(key => key !== id))} />{label}</label>)}
          </fieldset>;
        })}
      </>}
    </div> : !error && <p role="status">Loading permissions…</p>}
  </WorkspaceDialog>;
}

export function MemberPermissions({ id, name, workspace, disabled, featured = false }) {
  const [open, setOpen] = useState(false);
  const className = featured ? 'team-primary' : 'studio-button small sx-member-permissions';
  if (!hasFeature(workspace, 'staffPermissions'))
    return <PlanLock className={featured ? className : "sx-member-permissions"} feature="staffPermissions">Permissions</PlanLock>;
  return <>
    <button type="button" className={className} disabled={disabled}
      aria-label={(featured ? 'Manage access for ' : 'Permissions for ') + name} onClick={() => setOpen(true)}>
      {featured ? 'Manage access' : 'Permissions'}
    </button>
    {open && <PermissionDialog path={'/members/' + encodeURIComponent(id) + '/permissions'} name={name} onClose={() => setOpen(false)} />}
  </>;
}
