import { useState } from 'react';
import { ClipboardList, Copy } from 'lucide-react';
import toast from 'react-hot-toast';
import CrewCallSheet from '../../../components/CrewCallSheet';
import StudioButton from '../common/StudioButton';
import { WorkspaceDialog, WorkspaceField, WorkspaceError } from '../operations/WorkspaceUI';
import { recordError, useWorkspaceData, workspaceRequest } from '../operations/workspaceData';
import { useStudioPreferences } from '../common/StudioPreferences';
import { useStudioIdentity } from '../../../utils/studioIdentity';
import { formatWorkspaceDate, resolveWorkspaceTimezone } from '../../../utils/workspaceLocale';

function SheetEditor({ project, sessions, endpoint, current, close, reload }) {
  const { preferences } = useStudioPreferences();
  const { identity } = useStudioIdentity();
  const zone = resolveWorkspaceTimezone(preferences,identity?.timezone);
  const [draft,setDraft] = useState({
    title:project.type ? project.type + ' coverage' : 'Shoot assignment',
    timing:'', place:project.location || '', duties:'', days:'1',
  });
  const [review,setReview] = useState(false);
  const [revoke,setRevoke] = useState(false);
  const [link,setLink] = useState('');
  const [created,setCreated] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const visible = created || current;
  const change = (field,value) => setDraft({ ...draft,[field]:value });
  const edit = () => { setReview(false); setError(''); };
  const useSession = (_,id) => {
    const session = sessions.find(row => row._id === id);
    if (!session) return;
    const options = { day:'numeric',month:'short',year:'numeric',
      ...(!session.allDay && {hour:'numeric',minute:'2-digit'}) };
    const timing = formatWorkspaceDate(session.startDate || session.start,preferences,identity?.timezone,options) +
      (session.allDay ? ' · All day' : ' · ' + zone);
    setDraft({ ...draft, timing, place:session.location || project.location || '' });
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); toast.success('Crew link copied'); }
    catch { toast.error('Select the crew link and copy it manually.'); }
  };
  const submit = async event => {
    event.preventDefault();
    if (busy || (visible && !revoke)) return;
    if (!visible && !review) {
      setDraft(Object.fromEntries(Object.entries(draft).map(([key,value]) => [key,value.trim()])));
      if ([draft.title,draft.timing,draft.place,draft.duties].some(v => !v.trim())) {
        setError('Complete all four fields to review your call sheet.');
        return;
      }
      setError('');
      setReview(true);
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (revoke) {
        await workspaceRequest('delete',endpoint,{version:visible.version});
        toast.success('Crew link revoked');
        close();
      } else {
        const result = await workspaceRequest('post',endpoint,{
          ...draft, days:Number(draft.days), projectVersion:project.updatedAt, confirm:true,
        });
        setLink(window.location.origin + '/crew-brief#' + result.fragment);
        setCreated(result.sheet);
      }
      await reload();
    } catch (err) { setError(recordError(err)); }
    finally { setBusy(false); }
  };
  const heading = revoke ? 'Revoke crew link' : visible ? 'Shared call sheet' : review ? 'Review call sheet' : 'Prepare call sheet';
  return <WorkspaceDialog key={heading} title={heading} busy={busy} error={error}
    onClose={revoke ? () => setRevoke(false) : review && !visible ? edit : close}
    onSubmit={submit}
    submitLabel={revoke ? 'Confirm revocation' : review ? 'Create crew link' : 'Review call sheet'}
    footer={visible && !revoke ? <>
      <StudioButton type="button" variant="destructive" disabled={busy} onClick={() => setRevoke(true)}>Revoke link</StudioButton>
      <StudioButton type="button" variant="primary" disabled={busy} onClick={close}>Done</StudioButton>
    </> : null}>
    <div className="workspace-wide" style={{display:'grid',gap:16,minWidth:0}}>
      {visible || review ? <>
        {link && !revoke && <>
          <p>Copy the link before closing this window. For privacy, it’s shown only once.</p>
          <label className="studio-field"><span>Crew link</span><input className="studio-input" readOnly value={link} onFocus={e => e.target.select()} /></label>
          <StudioButton type="button" icon={Copy} onClick={copy}>Copy crew link</StudioButton>
        </>}
        {revoke && <p role="alert">This stops future access for everyone with the link. Previously printed or saved copies remain available.</p>}
        <CrewCallSheet sheet={visible || draft} />
        {!visible && <p>Anyone with the link can read and print only these details for {draft.days === '1' ? '24 hours' : draft.days + ' days'}. Check for private information before sharing.</p>}
        {visible && !link && !revoke && <p>Revoke this link to make a new one. Existing recipients will need the replacement.</p>}
        {!revoke && <p className="studio-muted">Editing the project record or adding a project note deactivates this link. Calendar changes do not update the sheet.</p>}
      </> : <>
        <p>Share a read-only assignment with freelancers. Leave out private client and billing information.</p>
        {sessions.length > 0 && <WorkspaceField label="Fill from a session" name="session" value="" onChange={useSession}
          options={[{value:'',label:'Use a session time and location'},...sessions.map(row => ({
            value:row._id,label:[row.title,formatWorkspaceDate(row.startDate || row.start,preferences,identity?.timezone)].join(' · '),
          }))]} />}
        {[
          ['title','Assignment title',100,'Wedding coverage'],
          ['timing','Call time and time zone',240,'12 May 2027, 7 am IST'],
          ['place','Meeting point',350,'Venue, entrance and parking'],
          ['duties','Assignment',2500,'Shots to cover, equipment and handoff instructions'],
        ].map(([key,label,maxLength,placeholder]) => {
          const Field = key === 'duties' ? 'textarea' : 'input';
          return <label key={key} className="studio-field"><span>{label}</span>
            <Field className="studio-input" required value={draft[key]} maxLength={maxLength}
              placeholder={placeholder} onChange={e => change(key,e.target.value)} />
          </label>;
        })}
        <WorkspaceField label="Link lifetime" name="days" value={draft.days} onChange={change}
          options={[{value:'1',label:'24 hours'},{value:'3',label:'3 days'},{value:'7',label:'7 days'}]} />
      </>}
    </div>
  </WorkspaceDialog>;
}
export default function CrewBriefControl({project,sessions}) {
  const [open,setOpen] = useState(false);
  const endpoint = '/api/studio-projects/' + project._id + '/crew-brief';
  const { data:[data],loading,error,reload } = useWorkspaceData([endpoint]);
  return <section className="studio-card project-hub-section">
    <header><ClipboardList size={18} aria-hidden="true"/><h2>Freelancer call sheet</h2></header>
    <p className="studio-muted">{data?.sheet
      ? 'A read-only link is active until ' + new Date(data.sheet.expiresAt).toLocaleString('en-IN') + '.'
      : 'Give crew the call time, meeting point and assignment without inviting them into your workspace.'}</p>
    <WorkspaceError error={error} retry={reload}/>
    <StudioButton type="button" disabled={loading || !!error} onClick={() => setOpen(true)}>
      {data?.sheet ? 'Manage crew link' : 'Prepare call sheet'}
    </StudioButton>
    {open && <SheetEditor {...{project,sessions,endpoint,reload}} current={data?.sheet} close={() => setOpen(false)} />}
  </section>;
}
