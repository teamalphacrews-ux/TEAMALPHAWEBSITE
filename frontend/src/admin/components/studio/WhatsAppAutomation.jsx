import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, BellRing, CalendarCheck2, Check, Circle, FileText, Images, Inbox, ReceiptText, RefreshCw, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { internationalWhatsAppPhone } from '../../../utils/whatsappData';
import { studioApi, studioAuth } from './leadUtils';
import { schedules, automationKeys, scheduleKeys, messageLabels, messageStates, recipient, activityPath,
  ownerReady, ownerChanged, changeOwnerNumber, unavailableReason, automationPreferences } from './whatsappSchedules';
import WhatsAppDeliverySummary from './WhatsAppDeliverySummary';
import WhatsAppApprovalStatus from './WhatsAppApprovalStatus';
import './whatsappAutomation.css';

const endpoint = studioApi + '/api/studio/settings/enquiry-form';
const icons = [Inbox, CalendarCheck2, FileText, Users, ReceiptText, Images];
const checks = [['whatsappSender', 'Studio sender'], ['whatsappCallback', 'Signed webhook'], ['httpsLinks', 'HTTPS website']];
const validSettings = result => result?.form && result.channels && Array.isArray(result.recent);

function SenderSetup({ channels }) {
  const provider = channels.whatsappProvider;
  const name = provider === 'telnyx' ? 'Telnyx' : provider === 'meta' ? 'Meta Cloud API' : '';
  const needsSender = !channels.whatsappSender || !channels.whatsappCallback;
  return <>
    <h3>1. Connect WhatsApp Business</h3>
    {name && <p>Provider · {name}</p>}
    <ul>{checks.map(([key, label]) =>
      <li key={key}>{channels[key] ? <Check size={15} aria-label="Configured" /> : <Circle size={12} aria-hidden />}{label}{!channels[key] && ' needed'}</li>)}</ul>
    {!channels.whatsappSender && <p><strong>No sender is available for this studio.</strong> Linking WhatsApp Web only opens manual chats.</p>}
    {channels.whatsappSender && !channels.whatsappCallback && <p>Automatic messages are paused until your administrator sets up the signed webhook.</p>}
    {!channels.httpsLinks && <p>Ask your administrator to set the HTTPS website address for messages with links.</p>}
    {needsSender && <details className="sx-wa-connect">
      <summary>{name ? 'How to finish ' + name + ' setup' : 'How to connect your studio number'}</summary>
      {provider !== 'meta' && <p><a href="https://portal.telnyx.com/" target="_blank" rel="noopener noreferrer">Telnyx <ArrowUpRight size={14} aria-hidden /></a>
        {' '}· To keep your existing number on the WhatsApp Business app, use coexistence if eligible. Confirm the connection on your phone and check the messaging profile with your administrator.</p>}
      {provider !== 'telnyx' && <p><strong>Meta Cloud API</strong> · Ask your administrator to check your business account, phone number ID and messaging permissions.</p>}
      <p>Your administrator must assign the sender, signed webhook and approved templates to this studio on the server. Keep API keys and tokens out of chats.</p>
      <p>After setup, select Refresh, then Verify sender &amp; templates.</p>
    </details>}
  </>;
}

function Activity({ recent }) {
  const [filter, setFilter] = useState('All');
  const rows = recent.filter(row => row.kind?.startsWith('whatsapp'));
  const visible = rows.filter(row => filter === 'All' || recipient(row.kind) === filter ||
    (filter === 'Needs review' && ['failed', 'unknown', 'skipped'].includes(row.state)));
  return <div>
    <div className="sx-wa-history">
      <p>Recent attempts in your local time. Provider acceptance comes before delivery. Check uncertain attempts with your provider before sending again.</p>
      <label>Show
        <select className="studio-input" value={filter} onChange={event => setFilter(event.target.value)}>
          {['All', 'Client', 'Owner', 'Crew', 'Needs review'].map(value => <option key={value}>{value}</option>)}
        </select>
      </label>
    </div>
    {!visible.length && <p className="sx-wa-empty">{rows.length ? 'No recent attempts match this filter.' : 'No recent WhatsApp activity.'}</p>}
    {visible.map(row => {
      const path = activityPath(row);
      const label = messageLabels[row.kind] || 'WhatsApp message';
      return <div className="sx-wa-row" key={row._id}>
        <span>{path ? <Link to={path}>{label} <ArrowUpRight size={13} aria-hidden /></Link> : <strong>{label}</strong>}
          <small>{recipient(row.kind)} · {new Date(row.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</small></span>
        <strong className="sx-wa-state" data-state={row.state}>{messageStates[row.state] || messageStates.unknown}</strong>
      </div>;
    })}
  </div>;
}

function OwnerNumber({ draft, busy, change }) {
  const phone = draft.whatsappOwnerPhone || '';
  const valid = !!internationalWhatsAppPhone(phone);
  return <div className="sx-wa-owner">
    <label htmlFor="sx-wa-owner-phone">Owner WhatsApp number <small>Only for owner alerts</small></label>
    <input type="tel" id="sx-wa-owner-phone" className="studio-input" value={phone}
      maxLength={35} autoComplete="off" disabled={busy} placeholder="+91" aria-invalid={!!phone && !valid}
      onChange={event => change(changeOwnerNumber(draft, event.target.value))} />
    {!!phone && !valid && <small role="alert">Include your country code, such as +91.</small>}
    <label className="sx-wa-consent">
      <input type="checkbox" checked={!!draft.whatsappOwnerConsent} disabled={busy || (!valid && !draft.whatsappOwnerConsent)}
        onChange={event => change(event.target.checked ? { ...draft, whatsappOwnerConsent: true } : changeOwnerNumber(draft, ''))} />
      <span>I agree to receive new enquiry alerts at this number.</span>
    </label>
    {draft.whatsappOwnerConsent && <small>Uncheck and save to remove this number and stop owner alerts.</small>}
  </div>;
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
  const [checkingApproval, setCheckingApproval] = useState(false);
  const [templates, setTemplates] = useState(null);
  const [verifyError, setVerifyError] = useState('');
  async function verifyApproval() {
    if (busy) return;
    setCheckingApproval(true);
    setData(current => ({ ...current, approval: { ...current.approval, result: null, checkedAt: null } }));
    try {
      const result = await axios.post(endpoint + '/verify-approval', {}, { ...studioAuth(), timeout: 90000 });
      const approval = result.data?.approval;
      if (!Array.isArray(approval?.missing) || (!approval.missing.length && !approval.result)) throw new Error();
      setData(current => ({ ...current, approval }));
    } catch {
      setData(current => ({ ...current, approval: { ...current.approval, result: 'unavailable' } }));
    } finally { setCheckingApproval(false); }
  }
  async function verify() {
    setChecking(true); setVerifyError(''); setSaved(false); setTemplates(null);
    try {
      const result = await axios.post(endpoint + '/verify-whatsapp', {}, { ...studioAuth(), timeout: 90000 });
      if (!result.data?.templates || typeof result.data.templates !== 'object') throw new Error();
      setTemplates(result.data.templates);
    } catch (e) {
      setTemplates({});
      setVerifyError(e.response?.data?.error || 'Could not check the sender and templates. Try again.');
    } finally { setChecking(false); }
  }

  useEffect(() => {
    const controller = new AbortController();
    axios.get(endpoint, { ...studioAuth(), timeout: 12000, signal: controller.signal }).then(({ data: result }) => {
      if (controller.signal.aborted) return;
      if (!validSettings(result)) throw new Error();
      setData(result); setDraft(result.form); setError('');
    }).catch(e => {
      if (!controller.signal.aborted) setError(e.response?.data?.error || 'Could not load WhatsApp settings.');
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision]);
  const reload = () => { setLoading(true); setTemplates(null); setVerifyError(''); setError(''); setSaved(false); refresh(value => value + 1); };
  const change = value => { setSaved(false); setDraft(value); };
  const goToReview = () => {
    review.current?.focus({ preventScroll: true });
    review.current?.scrollIntoView({ block: 'center' });
  };
  const busy = saving || loading || checking || checkingApproval;
  if (!draft) return loading ? <p role="status">Loading automation settings…</p> :
    <div role="alert">{error} <button className="studio-button" onClick={reload}>Retry</button></div>;

  const { form, channels } = data;
  const pending = automationKeys.filter(key => !!form[key] !== !!draft[key]);
  const ownerEdited = ownerChanged(form, draft);
  const changes = pending.length + Number(ownerEdited);
  const changed = changes > 0;
  const telnyx = channels.whatsappProvider === 'telnyx';
  const reason = key => unavailableReason(key, channels, draft, templates, form);
  const blocked = pending.filter(key => draft[key] && reason(key));
  const incomplete = ownerEdited && !!draft.whatsappOwnerPhone && !ownerReady(draft);
  const count = automationKeys.filter(key => form[key]).length;
  const held = automationKeys.filter(key => form[key] && unavailableReason(key, channels, form, templates)).length;
  const verified = automationKeys.filter(key => templates?.[key] === 'approved').length;
  const available = scheduleKeys(channels, draft, true, templates);
  async function save() {
    if (busy || !changed || incomplete || blocked.length) return;
    setSaving(true); setError(''); setSaved(false);
    try {
      const payload = automationPreferences(form, draft);
      const result = await axios.put(endpoint, payload, { ...studioAuth(), timeout: telnyx ? 90000 : 15000 });
      if (!validSettings(result.data) || pending.some(key => result.data.form[key] !== payload[key]) ||
        (ownerEdited && ownerChanged(payload, result.data.form))) throw new Error();
      setData(result.data); setDraft(result.data.form); setSaved(true);
    } catch (e) {
      setError(e.response?.data?.error || 'Save could not be confirmed. Refresh to check the current settings.');
    } finally { setSaving(false); }
  }

  return <section className="studio-card sx-wa" aria-label="WhatsApp automation">
    <div className="sx-wa-heading">
      <div><h2>WhatsApp automation</h2>
        <p role="status">{changed ? changes + (changes === 1 ? ' unsaved change' : ' unsaved changes') :
          count + ' of ' + automationKeys.length + ' switched on' + (held ? ' · ' + held + (held === 1 ? ' needs attention' : ' need attention') : '')}</p></div>
      {changed && !error ?
        <button type="button" className="studio-button small" onClick={goToReview} disabled={busy}>Review changes</button> :
        <button className="studio-button small" onClick={reload} disabled={busy}>
          <RefreshCw size={15} aria-hidden />{changed ? 'Discard & refresh' : 'Refresh'}</button>}
    </div>
    <div className="sx-wa-nav">
      <button onClick={() => setActivity(false)} aria-pressed={!activity}>Automations</button>
      <button onClick={() => setActivity(true)} aria-pressed={activity}>Activity</button>
    </div>
    <WhatsAppDeliverySummary delivery={data.delivery} recent={data.recent} />
    {activity ? <Activity recent={data.recent} /> : <>
      <div className="sx-wa-setup">
        <div>
          <SenderSetup channels={channels} />
          <h3>2. Check approved templates</h3>
          <p>{telnyx ? 'Verify before turning on new automations.' : 'Verify before selecting in bulk.'} This check sends no messages.</p>
          <button className="studio-button small" disabled={busy || !channels.whatsappSender || !channels.whatsappCallback}
            onClick={verify}>{checking ? 'Checking…' : 'Verify sender & templates'}</button>
          {verifyError ? <p role="alert">{verifyError}</p> :
            templates && <p role="status">Sender verified. {verified} of {automationKeys.length} templates approved. This check only verifies configuration.</p>}
        </div>
        <div>
          <h3>3. Record permission</h3>
          <p>Clients opt in on your form or through <Link to="/admin/crm">Enquiries</Link>. Record assignment permission in each <Link to="/admin/crew">crew profile</Link>. Anyone can reply STOP.</p>
          <OwnerNumber draft={draft} change={change} busy={busy} />
        </div>
      </div>
      <WhatsAppApprovalStatus status={data.approval} telnyx={telnyx} busy={busy} checking={checkingApproval} verify={verifyApproval} />
      <div className="sx-wa-bulk">
        <h3>Choose messages</h3>
        <button type="button" className="studio-button small" disabled={busy || !automationKeys.some(key => available[key] && !draft[key])}
          onClick={() => change(available)}>Select verified</button>
        <button type="button" className="studio-button small" disabled={busy || !automationKeys.some(key => draft[key])}
          onClick={() => change(scheduleKeys(channels, draft, false))}>Turn all off</button>
      </div>
      <div className="sx-wa-groups">
        {schedules.map(([title, options], index) => {
          const Icon = icons[index];
          return <section key={title}><h3><Icon size={17} aria-hidden />{title}</h3>
            {options.map(([key, label, description]) => {
              const unavailable = reason(key);
              return <label key={key} className="sx-wa-row">
                <span><strong>{label}</strong><small id={key + '-help'}>{description}</small>
                  {unavailable && <small className="sx-wa-reason" id={key + '-reason'}>{unavailable}</small>}</span>
                <input type="checkbox" role="switch" aria-label={label} aria-describedby={key + '-help' + (unavailable ? ' ' + key + '-reason' : '')}
                  checked={!!draft[key]} disabled={busy || (!!unavailable && !draft[key])}
                  onChange={event => change({ ...draft, [key]: event.target.checked })} />
              </label>;
            })}
          </section>;
        })}
      </div>
    </>}
    {(!activity || changed) && <div ref={review} tabIndex={-1}>
      {changed && [true, false].map(enabled => {
        const labels = pending.filter(key => !!draft[key] === enabled).map(key => messageLabels[key]);
        return labels.length ? <p key={String(enabled)}><strong>{enabled ? 'Turning on' : 'Turning off'}</strong> · {labels.join(', ')}</p> : null;
      })}
      {ownerEdited && <p>{incomplete ? 'Confirm your owner number or clear the field before saving.' :
        ownerReady(draft) ? 'Owner permission will be saved for the new number.' : 'Owner permission and number will be removed.'}</p>}
      {!!blocked.length && <p role="alert">Verify or turn off unavailable selections before saving · {blocked.map(key => messageLabels[key]).join(', ')}</p>}
      <p className="sx-wa-note"><BellRing size={16} aria-hidden />Enable reminders on each quote or invoice you want followed up. Existing unpaid invoices with reminders on can receive scheduled messages. WhatsApp charges may apply.</p>
    </div>}
    {error && <p role="alert">{error} Refresh to reload saved settings.</p>}
    {saved && <p role="status">WhatsApp settings saved.</p>}
    {changed && <div className="sx-wa-save">
      <button className="studio-button" disabled={busy} onClick={() => change(form)}>Discard</button>
      <button className="studio-button primary" disabled={busy || incomplete || !!blocked.length} onClick={save}>{saving ? 'Saving…' : 'Save automation'}</button>
    </div>}
  </section>;
}
