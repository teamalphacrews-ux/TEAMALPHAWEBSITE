import { useEffect, useState } from 'react';
import { Copy, ArrowUpRight, Link2, RefreshCw, Mail, MessageCircle } from 'lucide-react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { OperationsModal } from '../operations/OperationsUI';
import { studioApi, studioAuth } from './leadUtils';
import { messageLabels as actions, messageStates as statuses, activityPath, enquiryPreferences } from './whatsappSchedules';
import './enquiryFormSettings.css';

const endpoint = studioApi + '/api/studio/settings/enquiry-form';
const labels = {
  emailReply: 'Email the client a confirmation',
  ownerAlert: 'Email me when someone enquires',
  whatsappReply: 'Confirm enquiries on WhatsApp',
  whatsappPayment: 'Send WhatsApp payment reminders',
};

function FormSettings({ onClose }) {
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, reload] = useState(0);
  const [rotate, setRotate] = useState(false);
  const [activity, setActivity] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const telnyx = data?.channels.whatsappProvider === 'telnyx';
  useEffect(() => {
    const controller = new AbortController();
    axios.get(endpoint, { ...studioAuth(), timeout: 12000, signal: controller.signal }).then(({ data }) => {
      if (!data?.form || !data?.channels || !Array.isArray(data.recent)) throw new Error();
      setData(data); setDraft(data.form); setRotate(false); setMessage('');
    }).catch(e => { if (!controller.signal.aborted) setMessage(e.response?.data?.error || 'Form settings could not load. Try again.'); });
    return () => controller.abort();
  }, [version]);

  async function save() {
    if (!draft || busy) return;
    setBusy(true); setMessage('');
    try {
      const { data } = await axios.put(endpoint, enquiryPreferences(draft, rotate), { ...studioAuth(), timeout: telnyx ? 90000 : 15000 });
      setData(data); setDraft(data.form); setRotate(false); setCopyFailed(false);
      toast.success(data.form.enabled ? 'Enquiry form saved' : 'Enquiry form closed');
    } catch (e) {
      setMessage(e.response?.data?.error || 'Could not confirm your changes. Reopen the settings to check.');
    } finally { setBusy(false); }
  }
  const url = data?.form.path && window.location.origin + data.form.path;
  const changed = rotate || (draft && JSON.stringify(data.form) !== JSON.stringify(draft));
  async function copy() {
    try { await navigator.clipboard.writeText(url); toast.success('Form link copied'); }
    catch { setCopyFailed(true); }
  }
  function option(key, label, help, disabled = false) {
    return <label className="intake-option">
      <span><strong>{label}</strong>{help && <small>{help}</small>}</span>
      <input type="checkbox" role="switch" aria-label={label} disabled={busy || disabled}
        checked={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.checked })}/>
    </label>;
  }
  return <OperationsModal className="intake-settings" title="Enquiry form" onClose={onClose} busy={busy}
    description="Share a link that brings new enquiries straight into your pipeline."
    footer={<>
      {message && <span role="alert">{message}</span>}
      {activity || !draft ? <button type="button" className="studio-button" onClick={() => reload(version + 1)} disabled={busy || changed}><RefreshCw size={15} />Refresh</button> :
        <button type="button" className="studio-button" onClick={onClose} disabled={busy}>Close</button>}
      {draft && <button type="button" className="studio-button primary" onClick={save} disabled={busy || !changed}>{busy ? 'Saving…' : !data.form.enabled && draft.enabled ? 'Create link' : 'Save changes'}</button>}
    </>}>
    {!draft && !message && <p role="status">Loading form settings…</p>}
    {draft && <div className="intake-panel">
      <div className="intake-tabs">
        <button type="button" aria-pressed={!activity} onClick={() => setActivity(false)}>Preferences</button>
        <button type="button" aria-pressed={activity} onClick={() => setActivity(true)}>Message activity</button>
      </div>
      {activity ? <>
        <p>Recent email and WhatsApp activity. Provider acceptance does not confirm delivery.</p>
        {data.recent.length === 0 && <strong>No messages yet</strong>}
        {data.recent.map(row => <div className="intake-option" key={row._id}>
          <span>{activityPath(row) ? <a href={activityPath(row)}>{actions[row.kind] || 'Message'} <ArrowUpRight size={13} /></a> : actions[row.kind] || 'Message'}
          <small>{new Date(row.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</small></span>
          <strong>{statuses[row.state] || statuses.unknown}</strong>
        </div>)}
      </> : <>
        {option('enabled', 'Accept online enquiries', 'Anyone with the link can enquire. Each new enquiry counts towards your plan.')}
        {url && draft.enabled && <>
          <div className="intake-link-actions">
            <button type="button" className="studio-button" onClick={copy}><Copy size={16}/>Copy link</button>
            <a className="studio-button" href={url} target="_blank" rel="noreferrer">View form<ArrowUpRight size={15} /></a>
          </div>
          {copyFailed && <input readOnly className="studio-input" aria-label="Select the form link to copy" value={url} onFocus={e => e.target.select()} />}
          <label className="intake-rotate"><input type="checkbox" checked={rotate} onChange={e => setRotate(e.target.checked)} />Replace the link and retire the old one on save</label>
        </>}
        <label className="intake-option"><strong>First follow-up</strong>
          <select aria-label="First follow-up" className="studio-input" value={draft.followUpDays} onChange={e => setDraft({ ...draft, followUpDays: Number(e.target.value) })}>
            {[0,1,2,3,7,14].map(day => <option value={day} key={day}>{day === 0 ? 'Today' : day === 1 ? 'Tomorrow' : 'In ' + day + ' days'}</option>)}
          </select>
        </label>
        {data.channels.autoAssign && option('autoAssign', 'Assign new enquiries in turn',
          'Rotate online enquiries between active owners and admins with enquiry access.')}
        <section><h3><Mail size={16}/>Email</h3>
          <p>{data.channels.sender || 'Ask your administrator to configure a dedicated studio sender. Then test it in Settings → Email & messages.'}</p>
          {['emailReply','ownerAlert'].map(key => <div key={key}>{option(key, labels[key], null, !data.channels[key] && !draft[key])}</div>)}
        </section>
        <section><h3><MessageCircle size={16}/>WhatsApp Business</h3>
          <p>Collect the client’s permission here. WhatsApp charges may apply.</p>
          <a className="studio-button small" href="/admin/whatsapp">Manage WhatsApp automation <ArrowUpRight size={14}/></a>
          {['whatsappReply','whatsappPayment'].map(key => {
            const verifyFirst = telnyx && !data.form[key];
            const help = key === 'whatsappPayment' && !data.channels.payment ? 'Available on Plus and Pro.' :
              !data.channels[key] ? 'Connect a WhatsApp Business sender and approved template.' :
              verifyFirst ? 'Open Manage WhatsApp automation to verify and enable this message.' :
              key === 'whatsappPayment' ? 'Uses the schedule on linked, issued invoices with reminders on.' : '';
            return <div key={key}>{option(key, labels[key], help, (!data.channels[key] || verifyFirst) && !draft[key])}</div>;
          })}
        </section>
      </>}
    </div>}
  </OperationsModal>;
}

export default function EnquiryFormSettings() {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="studio-button intake-trigger" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Link2 size={16} aria-hidden />Enquiry form
    </button>
    {open && <FormSettings onClose={() => setOpen(false)} />}
  </>;
}
