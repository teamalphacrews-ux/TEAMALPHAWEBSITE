import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, BellRing, CalendarCheck2, Check, FileText, Images, ReceiptText, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { studioApi, studioAuth } from './leadUtils';
import { schedules, scheduleKeys, canEnable, messageLabels, messageStates, activityPath } from './whatsappSchedules';
import './whatsappAutomation.css';

const endpoint = studioApi + '/api/studio/settings/enquiry-form';
const icons = [CalendarCheck2, FileText, ReceiptText, Images];
const keys = schedules.flatMap(([,items]) => items.map(([key]) => key));

function TelnyxSetup() {
  return <details className="sx-wa-connect">
    <summary>Keep using the WhatsApp Business app with Telnyx</summary>
    <p>In Telnyx, open WhatsApp Messaging → Business Accounts → Add Account. Choose
      <strong> Enable WhatsApp Business App coexistence</strong> to keep your number on your phone.
      Avoid Add Number and keep your current registration.</p>
    <p>Confirm the connection in WhatsApp Business. You can decline to import past chats.
      New individual messages sync with the provider. You’ll need to pair linked devices again,
      and existing broadcast lists become read-only.</p>
    <p>Your administrator must connect the sender and signed webhook on the server.
      Once sync finishes, refresh here to verify your templates.</p>
    <a href="https://portal.telnyx.com/" target="_blank" rel="noopener noreferrer">
      Open Telnyx <ArrowUpRight size={15} aria-hidden />
    </a>
  </details>;
}

export default function WhatsAppAutomation() {
  const [data, setData] = useState(null);
  const review = useRef(null);
  const [draft, setDraft] = useState(null);
  const [activity, setActivity] = useState(false);
  const [revision, refresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [checking, setChecking] = useState(false);
  const [templates, setTemplates] = useState(null);
  async function verify() {
    setChecking(true); setError(''); setSaved(false); setTemplates(null);
    try {
      const result = await axios.post(endpoint + '/verify-whatsapp', {}, { ...studioAuth(), timeout:90000 });
      setTemplates(result.data.templates);
    } catch (e) { setError(e.response?.data?.error || 'Could not check the sender and templates. Try again.'); }
    finally { setChecking(false); }
  }

  useEffect(() => {
    const controller = new AbortController();
    axios.get(endpoint, { ...studioAuth(), timeout: 12000, signal: controller.signal }).then(({ data: result }) => {
      if (!result?.form || !result.channels || !Array.isArray(result.recent)) throw new Error();
      setData(result); setDraft(result.form); setError('');
    }).catch(e => {
      if (!controller.signal.aborted) setError(e.response?.data?.error || 'Could not load WhatsApp settings.');
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision]);
  const reload = () => { setLoading(true); setTemplates(null); setError(''); setSaved(false); refresh(value => value + 1); };
  const change = value => { setSaved(false); setDraft(value); };
  const pending = draft ? keys.filter(key => !!data.form[key] !== !!draft[key]) : [];
  const changes = pending.length;
  const changed = changes > 0;
  const goToReview = () => {
    review.current?.focus({ preventScroll: true });
    review.current?.scrollIntoView({ block: 'center' });
  };
  const busy = saving || loading || checking;

  async function save() {
    if (busy || !changed) return;
    setSaving(true); setError(''); setSaved(false);
    try {
      const result = await axios.put(endpoint, draft, { ...studioAuth(), timeout: data.channels.whatsappProvider === 'telnyx' ? 90000 : 15000 });
      setData(result.data); setDraft(result.data.form); setSaved(true);
    } catch (e) {
      setError(e.response?.data?.error || 'Save could not be confirmed. Refresh to check the current settings.');
    } finally { setSaving(false); }
  }
  if (!draft) return loading ? <p role="status">Loading automation settings…</p> :
    <div role="alert">{error} <button className="studio-button" onClick={reload}>Retry</button></div>;

  const { form, channels } = data;
  const telnyx = channels.whatsappProvider === 'telnyx';
  const count = keys.filter(key => form[key] && channels[key] && (key !== 'whatsappReply' || form.enabled)).length;
  const recent = data.recent.filter(row => row.kind.startsWith('whatsapp'));
  const setup = !channels.whatsappSender || !channels.whatsappCallback || !channels.httpsLinks;
  return <section className="studio-card sx-wa" aria-label="Client automation">
    <div className="sx-wa-heading">
      <div><h2>Client automation</h2>
        <p role="status">{changed ? changes + (changes === 1 ? ' unsaved change' : ' unsaved changes') :
          setup ? 'Setup required' : count ? count + (count === 1 ? ' automation enabled' : ' automations enabled') : 'Automation is off'}</p></div>
      {changed && !error ?
        <button type="button" className="studio-button small" onClick={goToReview} disabled={busy}>Review changes</button> :
        <button className="studio-button small" onClick={reload} disabled={busy}>
          <RefreshCw size={15} aria-hidden />Refresh</button>}
    </div>
    <div className="sx-wa-nav">
      <button onClick={() => setActivity(false)} aria-pressed={!activity}>Automations</button>
      <button onClick={() => setActivity(true)} aria-pressed={activity}>Activity</button>
    </div>
    {activity ? <div>
      <p>Recent WhatsApp attempts. Provider acceptance comes before delivery. Check uncertain attempts with your provider before sending again.</p>
      {!recent.length && <p className="sx-wa-empty">No WhatsApp activity yet.</p>}
      {recent.map(row => <div className="sx-wa-row" key={row._id}>
        <span><Link to={activityPath(row)}>{messageLabels[row.kind]} <ArrowUpRight size={13} aria-hidden /></Link>
          <small>{new Date(row.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</small></span>
        <strong className="sx-wa-state">{messageStates[row.state]}</strong>
      </div>)}
    </div> : <>
      {setup && <div className="sx-wa-setup"><strong>Connect WhatsApp Business</strong>
        <p>Connect a studio sender, signed webhook and HTTPS website. Automated messages need approved utility templates. WhatsApp Web is for manual chats.</p>
        <ul>{[['whatsappSender','Studio sender'],['whatsappCallback','Webhook credentials'],['httpsLinks','HTTPS website']].map(([key,label]) =>
          <li key={key}>{channels[key] ? <Check size={15} aria-label="Configured"/> : <span aria-hidden>○</span>}{label}{!channels[key] && ' needed'}</li>)}</ul>
        {(telnyx || !channels.whatsappSender) && <TelnyxSetup />}
      </div>}
      {telnyx && !setup && <div className="sx-wa-provider">
        <strong>Telnyx · WhatsApp Business</strong>
        <p>{templates ? 'Coexistence was active at the last check.' :
          'Verify your number and templates before enabling new automations. You can turn them off at any time.'}</p>
      </div>}
      <p>Messages go to clients who opt in on your <Link to="/admin/crm">enquiry form</Link> or whose permission you record in Enquiries. They can reply STOP at any time.</p>
      {templates && <p role="status">The number belongs to this business. {Object.values(templates).filter(state=>state==='approved').length} of {keys.length} templates passed. This check does not test delivery.</p>}
      <div className="sx-wa-bulk">
        {channels.whatsappSender && channels.whatsappCallback &&
          <button className="studio-button small" disabled={busy} onClick={verify}>{checking ? 'Checking…' : 'Verify sender & templates'}</button>}
        <button type="button" className="studio-button small" disabled={busy || !keys.some(key => !draft[key] && canEnable(channels, draft, key, templates))}
          onClick={() => change(scheduleKeys(channels, draft, true, templates))}>Select available</button>
        <button type="button" className="studio-button small" disabled={busy || !keys.some(key => draft[key])}
          onClick={() => change(scheduleKeys(channels, draft, false))}>Turn all off</button>
      </div>
      <div className="sx-wa-groups">
        {schedules.map(([title, options], index) => {
          const Icon = icons[index];
          return <section key={title}><h3><Icon size={17} aria-hidden />{title}</h3>
            {options.map(([key,label,description]) => {
              const status = templates?.[key];
              const reason = !channels.payment && ['whatsappPayment','whatsappQuoteReminder','whatsappInvoiceReminder'].includes(key)
                ? 'Requires Plus or Pro.' : key === 'whatsappReply' && !draft.enabled ? 'Open the enquiry form first.' :
                !channels[key] && !setup ? 'Sender or template missing.' : status === 'ineligible' ? 'Check template approval, language and fields.' :
                status === 'unavailable' ? 'Template could not be verified.' : status === 'missing' ? 'Template missing.' : '';
              return <label key={key} className="sx-wa-row">
                <span><strong>{label}</strong><small>{description}</small>{reason && <small>{reason}</small>}</span>
                <input type="checkbox" role="switch" aria-label={label} checked={!!draft[key]}
                  disabled={busy || ((!canEnable(channels, draft, key, templates) || !!reason) && !draft[key])}
                  onChange={e => change({ ...draft, [key]: e.target.checked })} />
              </label>;
            })}
          </section>;
        })}
      </div>
    </>}
    {(!activity || changed) && <div ref={review} tabIndex={-1}>
      {changed && [true, false].map(enabled => {
        const labels = pending.filter(key => draft[key] === enabled).map(key => messageLabels[key]);
        return labels.length ? <p key={String(enabled)}><strong>{enabled ? 'Turning on' : 'Turning off'}</strong> · {labels.join(', ')}</p> : null;
      })}
      <p className="sx-wa-note"><BellRing size={16} aria-hidden />Enable reminders on each quote or invoice you want followed up. Existing unpaid invoices with reminders on can receive scheduled messages. WhatsApp charges may apply.</p>
    </div>}
    {error && <p role="alert">{error} Refresh to reload saved settings.</p>}
    {saved && <p role="status">WhatsApp settings saved.</p>}
    {changed && <div className="sx-wa-save">
      <button className="studio-button" disabled={busy} onClick={() => change(form)}>Discard</button>
      <button className="studio-button primary" disabled={busy} onClick={save}>{saving ? 'Saving…' : 'Save automation'}</button>
    </div>}
  </section>;
}
