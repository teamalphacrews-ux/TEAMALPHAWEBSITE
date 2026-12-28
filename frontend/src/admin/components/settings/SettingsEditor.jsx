import StudioButton from '../common/StudioButton';
import StudioSelect from '../common/StudioSelect';
import { useEffect, useId, useRef, useState } from 'react';
import { Upload, Plus, Trash2, ExternalLink, Instagram, Facebook, MessageCircle, Mail, ChevronDown } from 'lucide-react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { WorkspaceField, WorkspaceError } from '../operations/WorkspaceUI';
import { recordError } from '../operations/workspaceData';
import { operationAuth } from '../operations/operationsUtils';
import SettingsIcon from './SettingsIcon';
import SettingsConnections from './SettingsConnections';
import API from '../../../utils/apiConfig';
import { studioImageUrl, studioImageFallback, whatsappContactUrl } from '../../../utils/studioIdentity';
import { confirmProfileImage, isStudioProfileImagePath, profilePhotoRemoval } from '../../../utils/studioProfileImage';
import { useAuth } from '../../../context/AuthContext';
import { hasFeature, templateLimit } from '../../../saas/planAccess';
import { PlanLock } from '../../../saas/PlanLock';
import { SettingsGroup } from './SettingsDisclosures';
import PaymentDetailsSettings from './PaymentDetailsSettings';
import QuotePresetsEditor from './QuotePresetsEditor';
import './productionTemplateSettings.css';
import './settingsEditorPolish.css';

export function SettingsToggle({ label, description, value, onChange, disabled = false }) {
  const descriptionId = useId();
  return <label className={'settings-toggle studio-switch-control' + (disabled ? ' is-disabled' : '')}><span><strong>{label}</strong>{description && <small id={descriptionId}>{description}</small>}</span><span className="studio-switch-state" aria-hidden="true">{value ? 'On' : 'Off'}</span><input type="checkbox" role="switch" aria-label={label} aria-describedby={description ? descriptionId : undefined} checked={!!value} onChange={event => onChange(event.target.checked)} disabled={disabled} /><span className="settings-switch studio-switch-track" aria-hidden="true" /></label>;
}
function BrandPreview({ values }) {
  const accent = /^#[a-f\d]{6}$/i.test(values.colorTheme || '') ? values.colorTheme : '#34496f';
  const logo = /^(https:\/\/|\/assets\/|\/api\/studio\/profile-images\/)/i.test(values.logoUrl || '') ? values.logoUrl : '';
  const fonts = { modern: 'var(--client-document-modern-font, ui-sans-serif, system-ui, sans-serif)', classic: 'Georgia, serif', editorial: 'Bodoni Moda, Georgia, serif' };
  return <aside className="settings-brand-preview" aria-label="Document brand preview" style={{ '--settings-preview-accent': accent }}>
    <div className="settings-brand-preview-label"><span>Live preview</span><small>New document style</small></div>
    <div className="settings-brand-preview-sheet">
      <div className="settings-brand-preview-identity"><img src={studioImageUrl(logo)} onError={studioImageFallback} alt="Document logo" /><div><strong style={{ fontFamily: fonts[values.fontTheme] || fonts.modern }}>{values.studioName || 'Your studio'}</strong><p>{values.legalName || 'Photography & cinematography'}</p></div></div>
      <p className="settings-brand-preview-address">{values.address || 'Your studio address'}</p>
      <div className="settings-brand-preview-rule" />
      <h3><span style={{ fontFamily: fonts[values.fontTheme] || fonts.modern }}>A story, beautifully told.</span></h3>
      <p>Your logo, typography and accent colour come together on new quotations and invoices.</p>
      <span className="settings-brand-preview-accent">Your signature colour <i aria-hidden="true" /></span>
    </div>
    <small>Style preview only. Existing documents keep their saved design.</small>
  </aside>;
}
const Help = ({ children }) => <p className="settings-help">{children}</p>;
const newId = () => 'tpl-' + Array.from(crypto.getRandomValues(new Uint8Array(10)), n => n.toString(16).padStart(2, '0')).join('');
function ReminderDays({ label, value, onChange }) {
  return <fieldset className="settings-reminder-days">
    <legend>{label}</legend>
    <div>
      {value.map((day, index) => <div className="settings-reminder-day" key={index}>
        <span aria-hidden="true">Day</span>
        <input className="studio-input" type="number" min="1" max="365" value={day} aria-label={label + ' ' + (index + 1)}
          onChange={event => onChange(value.map((v, i) => i === index ? Number(event.target.value) : v))} />
        <StudioButton type="button" variant="icon" icon={Trash2} label={'Remove ' + label + ' ' + (index + 1)}
          disabled={value.length <= 1} onClick={() => onChange(value.filter((_, i) => i !== index))} />
      </div>)}
      <StudioButton type="button" variant="outline" icon={Plus} disabled={value.length >= 12}
        onClick={() => onChange([...value, Math.min(365, Math.max(0, ...value) + 7)])}>Add day</StudioButton>
    </div>
  </fieldset>;
}

function PaymentMilestones({ value, onChange, defaultDays }) {
  const allocated = value.reduce((sum, row) => sum + Number(row.percent), 0);
  const valid = Math.abs(allocated - 100) <= .001;
  const editMilestone = (index, key, next) => onChange(value.map((row, i) => i === index ? { ...row, [key]: next } : row));

  return <>
    <div className="settings-payment-plan">
      {value.map((row, index) => <fieldset className="settings-milestone" key={index}>
        <legend className="sr-only">Payment milestone {index + 1}</legend>
        <label className="studio-field"><span>Milestone</span>
          <input className="studio-input" value={row.label} maxLength={100} onChange={event => editMilestone(index, 'label', event.target.value)} />
        </label>
        <label className="studio-field"><span>Amount (%)</span>
          <input className="studio-input" type="number" min=".01" max="100" step=".01" value={row.percent}
            onChange={event => editMilestone(index, 'percent', Number(event.target.value))} />
        </label>
        <label className="studio-field"><span>Due in days</span>
          <input className="studio-input" type="number" min="0" max="730" value={row.offsetDays}
            onChange={event => editMilestone(index, 'offsetDays', Number(event.target.value))} />
        </label>
        <StudioButton type="button" variant="icon" icon={Trash2} label={'Remove payment milestone ' + (index + 1)}
          disabled={value.length <= 1} onClick={() => onChange(value.filter((_, i) => i !== index))} />
      </fieldset>)}
    </div>
    <div className="settings-inline-actions settings-milestone-footer">
      <StudioButton type="button" variant="outline" icon={Plus} disabled={value.length >= 8}
        onClick={() => onChange([...value, { label: 'New milestone', percent: 0, offsetDays: defaultDays }])}>Add milestone</StudioButton>
      <strong className={valid ? 'settings-valid-total' : 'settings-invalid-total'}>{allocated.toFixed(2)}% of 100%</strong>
    </div>
  </>;
}
function ProfilePhoto({ values, change, beginProfilePhotoUpload, saving }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false), [useAsLogo, setUseAsLogo] = useState(true), [error, setError] = useState('');
  const uploadLock = useRef(false);
  const pendingUpload = useRef(null);
  useEffect(() => () => {
    pendingUpload.current?.controller.abort();
    pendingUpload.current?.release();
    pendingUpload.current = null;
  }, []);
  const usedAsLogo = values.profilePhotoUrl && values.logoUrl === values.profilePhotoUrl;
  const remove = () => Object.entries(profilePhotoRemoval(values)).forEach(([key, value]) => change(key, value));
  const upload = async event => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file || uploadLock.current) return;
    setError('');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) { setError('Choose a JPEG, PNG or WebP image no larger than 2 MB.'); return; }
    const release = beginProfilePhotoUpload?.();
    if (!release) { setError('Wait for your settings to finish saving before uploading a photo.'); return; }
    const controller = new AbortController();
    pendingUpload.current = { controller, release };
    uploadLock.current = true; setBusy(true);
    try {
      const form = new FormData(); form.append('image', file);
      const { data: result } = await axios.post(API + '/api/studio/profile-images', form, { ...operationAuth(), timeout: 30000, signal: controller.signal });
      if (!isStudioProfileImagePath(result.url)) throw new Error('The studio could not confirm your photo upload. Please retry.');
      await confirmProfileImage(studioImageUrl(result.url), { signal: controller.signal });
      if (controller.signal.aborted) return;
      change('profilePhotoUrl', result.url); if (useAsLogo) change('logoUrl', result.url);
      toast.success('Photo uploaded. Save settings to apply it.');
    } catch (failure) { if (!controller.signal.aborted) setError(['ECONNABORTED', 'ETIMEDOUT'].includes(failure.code) ? 'The upload timed out before the studio confirmed it. Your current photo is unchanged. Please retry.' : failure?.response ? recordError(failure) : failure.message || 'Your studio photo could not be uploaded. Please retry.'); }
    finally { release(); uploadLock.current = false; if (!controller.signal.aborted) setBusy(false); if (pendingUpload.current?.controller === controller) pendingUpload.current = null; }
  };
  return <div className="settings-profile-photo"><img src={studioImageUrl(values.profilePhotoUrl || values.logoUrl)} onError={studioImageFallback} alt="Studio profile" /><div><strong>Studio profile photo</strong><p>JPEG, PNG or WebP · up to 2 MB. Uploaded photos are public brand images.</p><div className="settings-inline-actions"><StudioButton type="button" size="sm" icon={Upload} loadingIcon={Upload} loading={busy} disabled={saving} loadingLabel="Uploading studio photo" onClick={() => input.current?.click()}>Update photo</StudioButton>{values.profilePhotoUrl && <button type="button" className="studio-button small" disabled={busy || saving} onClick={remove}>Remove photo</button>}</div><label className="settings-check"><input type="checkbox" checked={useAsLogo} disabled={busy || saving} onChange={event => setUseAsLogo(event.target.checked)} />Use uploaded photo as the logo on new documents</label>{usedAsLogo && <p className="settings-profile-photo-note">Removing this photo also resets your default document logo. Existing documents keep their saved logo.</p>}<input ref={input} type="file" accept="image/jpeg,image/png,image/webp" disabled={saving} onChange={upload} hidden /><WorkspaceError error={error} /></div></div>;
}
function EmailStatus() {
  const { user } = useAuth();
  const preview = user?.isPreview === true;
  const [status, setStatus] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const testLock = useRef(false);
  useEffect(() => {
    if (preview) return;
    const controller = new AbortController();
    axios.get(API + '/api/studio/email/status', { signal: controller.signal, timeout: 15000, ...operationAuth() }).then(result => setStatus(result.data)).catch(failure => { if (!axios.isCancel(failure)) setError('Email connection status is unavailable.'); });
    return () => controller.abort();
  }, [preview]);
  const test = async () => {
    if (testLock.current) return;
    testLock.current = true;
    setBusy(true); setError('');
    try { const { data: result } = await axios.post(API + '/api/studio/email/test', {}, { ...operationAuth(), timeout: 20000 }); if (typeof result?.message !== 'string') throw new Error('The mail service did not confirm this test.'); toast.success(result.message); }
    catch (failure) { setError(['ECONNABORTED', 'ETIMEDOUT'].includes(failure.code) ? 'The mail server did not confirm the test in time. It may still arrive; check your inbox before retrying.' : recordError(failure)); }
    finally { testLock.current = false; setBusy(false); }
  };
  return <><div className="settings-mail-status"><SettingsIcon id="communication" icon={Mail} tone="rose" size={38} /><div><strong>{preview ? 'Email delivery preview' : status ? status.configured ? 'Email delivery configured' : 'Email delivery needs setup' : error ? 'Email delivery unavailable' : 'Checking email delivery…'}</strong><p>{preview ? 'Connect your studio mail service in the live workspace to send a test.' : status?.sender || 'Uses your studio’s secure mail service.'}</p></div><StudioButton type="button" size="sm" icon={Mail} disabled={preview || !status?.configured} loading={busy} onClick={test} loadingLabel="Sending test email">Send test to my email</StudioButton></div><WorkspaceError error={error} /></>;
}
export default function SettingsEditor({ tab, values, change, changeNested, beginProfilePhotoUpload, saving = false }) {
  const { user } = useAuth();
  const quoteReminders = hasFeature(user?.workspace, 'quoteReminders');
  const paymentReminders = hasFeature(user?.workspace, 'paymentReminders');
  const field = (label, name, options = {}, group) => <WorkspaceField key={(group || '') + name} label={label} name={name} value={group ? values[group]?.[name] : values[name]} onChange={(key, value) => { const next = options.type === 'number' ? Number(value) : value; if (group) changeNested(group, key, next); else change(key, next); }} {...options} />;
  const fields = (items, group) => <div className="settings-editor-fields">{items.map(([label, name, options]) => field(label, name, options || {}, group))}</div>;
  const toggle = (group, key, label, description) => <SettingsToggle key={key} label={label} description={description} value={values[group][key]} onChange={value => changeNested(group, key, value)} />;
  const billing = values.billingDefaults, milestones = billing.paymentMilestones || [];
  const templates = values.productionDefaults.templates || [];
  const limit = templateLimit(user?.workspace);
  const [selectedTemplate, setSelectedTemplate] = useState('');
  const templateList = useRef(null);
  useEffect(() => {
    const list = templateList.current;
    if (!list) return;
    const reveal = event => setSelectedTemplate(event.detail);
    list.addEventListener('studio-settings-reveal-template', reveal);
    return () => list.removeEventListener('studio-settings-reveal-template', reveal);
  }, [tab]);
  const activeTemplate = templates.find(template => template.id === selectedTemplate) || templates.find(template => template.id === values.productionDefaults.defaultTemplateId) || templates[0];
  const updateTemplate = (id, patch) => changeNested('productionDefaults', 'templates', templates.map(template => template.id === id ? { ...template, ...patch } : template));
  const updateStage = (template, index, patch) => updateTemplate(template.id, { stages: template.stages.map((stage, i) => i === index ? { ...stage, ...patch } : stage) });
  const revealTemplate = (id, stageIndex) => requestAnimationFrame(() => {
    const template = templateList.current?.querySelector('[data-settings-template="' + CSS.escape(id) + '"]');
    if (stageIndex === undefined) {
      template?.querySelector('.settings-template-heading')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    const stage = template?.querySelector('[data-settings-stage="' + stageIndex + '"]');
    if (stage) stage.open = true;
    stage?.scrollIntoView({ block: 'nearest' });
    stage?.querySelector('summary')?.focus({ preventScroll: true });
  });
  if (tab === 'profile') return <>
    <SettingsGroup defaultOpen title="Studio identity" description="The name and business details your clients recognise.">
      <ProfilePhoto values={values} change={change} beginProfilePhotoUpload={beginProfilePhotoUpload} saving={saving} />
      {fields([['Studio name', 'studioName', { required: true }], ['Legal business name', 'legalName'], ['GSTIN', 'gstin', { help: 'Optional. Your 15-character GST identification number.' }]])}
    </SettingsGroup>
    <SettingsGroup title="Contact details" description="Keep your studio’s primary contact information in one place.">
      {fields([['Contact email', 'email', { type: 'email' }], ['Contact phone', 'phone', { type: 'tel' }], ['Website', 'website', { type: 'url' }], ['Studio address', 'address', { type: 'textarea', wide: true }]])}
    </SettingsGroup>
    <SettingsGroup title="Social & business channels" description="Direct links clients can use to reach your studio.">
      {fields([['WhatsApp Business number', 'whatsappNumber', { type: 'tel', help: 'Include country code, for example +919876543210.' }], ['WhatsApp greeting', 'whatsappMessage', { help: 'Prefilled message for your WhatsApp contact link.' }], ['Instagram profile', 'instagramUrl', { type: 'url', help: 'Full https://www.instagram.com/… link.' }], ['Facebook page', 'facebookUrl', { type: 'url', help: 'Full https://www.facebook.com/… link.' }]])}
      <div className="settings-channel-links">{whatsappContactUrl(values.whatsappNumber, values.whatsappMessage) && <a href={whatsappContactUrl(values.whatsappNumber, values.whatsappMessage)} target="_blank" rel="noreferrer"><MessageCircle size={16} />Open WhatsApp<ExternalLink size={12} /></a>}{values.instagramUrl?.startsWith('https://') && <a href={values.instagramUrl} target="_blank" rel="noreferrer"><Instagram size={16} />Instagram<ExternalLink size={12} /></a>}{values.facebookUrl?.startsWith('https://') && <a href={values.facebookUrl} target="_blank" rel="noreferrer"><Facebook size={16} />Facebook<ExternalLink size={12} /></a>}</div>
      <Help>These contact links open the relevant app or website. The WhatsApp profile link opens a manual chat. Manage available automation separately in WhatsApp.</Help>
    </SettingsGroup>
  </>;
  if (tab === 'branding') return <div className="settings-brand-layout"><SettingsGroup defaultOpen title="Document identity" description="Set a consistent starting point for every new client document.">{fields([['Document logo URL', 'logoUrl', { help: 'Upload your studio photo in Studio profile or use a secure image URL.' }], ['Default cover image URL', 'coverImage', { help: 'A studio /assets/ image or an HTTPS URL.' }], ['Document accent colour', 'colorTheme', { type: 'color' }], ['Document typography', 'fontTheme', { options: [{ value: 'modern', label: 'Modern' }, { value: 'classic', label: 'Classic' }, { value: 'editorial', label: 'Editorial' }] }]])}<Help>Changes apply to new documents. You can still customise each quotation and invoice individually.</Help></SettingsGroup><BrandPreview values={values} /></div>;
  if (tab === 'billing') return <>
    <PaymentDetailsSettings values={values} change={change} />
    <SettingsGroup title="Document references" description="Choose how new quotations and invoices are identified.">{fields([['Quotation prefix', 'quotationPrefix'], ['Invoice prefix', 'invoicePrefix'], ['Numbering style', 'numberingMode', { options: [{ value: 'reference', label: 'Unique reference' }, { value: 'sequence', label: 'Sequential number' }] }], ['Invoice due in (days)', 'invoiceDueDays', { type: 'number', min: billing.paymentScheduleEnabled ? 1 : 0, max: 730 }]], 'billingDefaults')}
    {toggle('billingDefaults', 'includeFinancialYear', 'Include financial year', 'Add the Indian financial year to new document references.')}<Help>References are generated when a document is created. Existing document numbers remain unchanged.</Help></SettingsGroup>
    <SettingsGroup title="Tax & discounts" description="Set the starting amounts for new quotations and invoices.">{fields([['Default tax (%)', 'defaultTaxPercent', { type: 'number', min: 0, max: 100, step: '.01' }], ['Default discount type', 'defaultDiscountType', { options: [{ value: 'amount', label: 'Fixed amount (₹)' }, { value: 'percent', label: 'Percentage (%)' }] }], ['Default discount', 'defaultDiscountValue', { type: 'number', min: 0, max: billing.defaultDiscountType === 'percent' ? 100 : 100000000, step: '.01' }]], 'billingDefaults')}</SettingsGroup>
    <SettingsGroup title="Default payment plan" description="Split new invoices into clear payment milestones.">{toggle('billingDefaults', 'paymentScheduleEnabled', 'Use a default payment plan', 'Create installments on new invoices using the milestones below.')}<Help>Due days are counted from issue date. Milestones must fit within the default invoice due date.</Help>
    <PaymentMilestones value={milestones} defaultDays={billing.invoiceDueDays}
      onChange={value => changeNested('billingDefaults', 'paymentMilestones', value)} /></SettingsGroup>
  </>;
  if (tab === 'automation') return <>
    <SettingsGroup defaultOpen title="Quotation & invoice workflow" description="Choose what happens when a client accepts a quotation.">{fields([['Default quotation validity (days)', 'quotationValidityDays', { type: 'number', min: 0, max: 365, required: true }]])}
    {toggle('automation', 'autoCreateInvoice', 'Create an invoice when a quote is accepted', 'The invoice is created as a draft for your studio to review.')}
    <SettingsToggle label="Studio approval before invoice issue" description="Required. Payment schedules become visible after your studio issues the invoice." value onChange={() => {}} disabled /></SettingsGroup>
    <SettingsGroup title="Client reminders" description="Set the reminder schedule for new client documents.">
      {quoteReminders ? <>
        {toggle('automation', 'quoteRemindersEnabled', 'Quotation reminders', 'Default for new quotations. Reminders stop after acceptance or expiry.')}
        <ReminderDays label="Quotation reminder days after sending" value={values.automation.quoteReminderDays} onChange={value => changeNested('automation', 'quoteReminderDays', value)} />
      </> : <PlanLock feature="quoteReminders">Quote follow-ups</PlanLock>}
      {paymentReminders ? <>
        {toggle('automation', 'invoiceRemindersEnabled', 'Payment reminders', 'Default for new issued invoices with an outstanding balance.')}
        <ReminderDays label="Invoice reminder days after due date" value={values.automation.invoiceReminderDays} onChange={value => changeNested('automation', 'invoiceReminderDays', value)} />
      </> : <PlanLock feature="paymentReminders">Payment reminders</PlanLock>}
      <Help>{quoteReminders || paymentReminders ? 'Client email reminders require a configured studio mail service.' : 'Automatic reminders are paused on Starter. Your saved schedules are kept.'}</Help>
    </SettingsGroup>
    <SettingsGroup title="Team notifications" description="Keep your team informed of changes that need attention.">{[['notifyQuoteAccepted', 'Quote accepted', 'Notify your team when a client accepts a quotation.'], ['notifyPaymentOverdue', 'Overdue payments', 'Flag issued invoices with outstanding balances.'], ['notifyAssignments', 'Crew assignments', 'Show new or changed event assignments.'], ['notifyDeliveryDue', 'Delivery deadlines', 'Flag pending production tasks due today or overdue.'], ['dailyDigestEnabled', 'Daily studio briefing', 'One in-app summary of enquiries, events and pending tasks.']].map(([key, label, description]) =>
      key === 'notifyAssignments' && !hasFeature(user?.workspace, 'crew')
        ? <PlanLock key={key} feature="crew">{label}</PlanLock>
        : toggle('automation', key, label, description))}
    {field('Daily briefing hour (IST)', 'dailyDigestHour', { type: 'number', min: 0, max: 23 }, 'automation')}</SettingsGroup>
  </>;
  if (tab === 'communication') return <>
    <SettingsGroup defaultOpen title="Outgoing email" description="Studio messages sent with quotations, invoices and reminders."><EmailStatus />{fields([['Sender display name', 'senderName'], ['Reply-to email', 'replyTo', { type: 'email' }]], 'communication')}<Help>Gmail mailbox sync is read-only and separate from outgoing email delivery. Save your changes before sending a test.</Help></SettingsGroup>
    <SettingsGroup title="Client messages" description="Give your quotation and invoice emails a consistent voice.">{fields([['Quotation email subject', 'quoteSubject'], ['Invoice email subject', 'invoiceSubject'], ['Quotation email message', 'quoteMessage', { type: 'textarea', wide: true }], ['Invoice email message', 'invoiceMessage', { type: 'textarea', wide: true }]], 'communication')}<Help>Leave a message blank to use the standard studio message.</Help></SettingsGroup>
    <SettingsGroup title="Support & delivery notes" description="Help clients understand your response times and deliverables.">{fields([['Support hours & response time', 'supportHours', { type: 'textarea', wide: true, help: 'Shown with client support.' }]], 'communication')}{fields([['Default quotation terms', 'quotationTerms', { type: 'textarea', wide: true }], ['Standard deliverables', 'defaultDeliverables', { type: 'textarea', wide: true }]])}</SettingsGroup>
  </>;
  if (tab === 'quote-presets') return <QuotePresetsEditor value={values.quotePresets}
    onChange={(key, list) => changeNested('quotePresets', key, list)} />;
  if (tab === 'production') return <SettingsGroup defaultOpen className="settings-production-playbook" title="Template library" description="Reusable checklists for photos, films and albums.">
    <Help>
      {Number.isFinite(limit) && (templates.length > limit
        ? `Your plan includes ${limit} production templates. You can still use and edit all ${templates.length} saved templates. `
        : `${templates.length} of ${limit} production templates used. `)}
      Booking applies the default template. Deadlines count from the later of the last shoot and the project end date. Meetings are excluded. With no schedule, we use the requested shoot date or the day the template is applied.
    </Help>
    <div className="settings-production-controls">
      {field('Default production template', 'defaultTemplateId', { options: [{ value: '', label: 'No automatic template' }, ...templates.map(template => ({ value: template.id, label: template.name || 'Untitled template' }))] }, 'productionDefaults')}
      {templates.length >= limit ? (
        <PlanLock feature="productionTemplates" detail={{ used: templates.length }}>Add template</PlanLock>
      ) : (
        <StudioButton type="button" variant="outline" icon={Plus} aria-label="Add production template" disabled={!user?.workspace && templates.length >= 20} onClick={() => {
          const id = newId();
          setSelectedTemplate(id);
          changeNested('productionDefaults', 'templates', [...templates, {
            id, name: 'New production template',
            stages: [
              { title: 'Photo selection & editing', category: 'Photos', dueDays: 30, clientVisible: true },
              { title: 'Album design', category: 'Album', dueDays: 60, clientVisible: true },
              { title: 'Traditional video', category: 'Traditional video', dueDays: 45, clientVisible: true },
              { title: 'Cinematic film', category: 'Cinematic video', dueDays: 60, clientVisible: true },
            ],
          }]);
          revealTemplate(id);
        }}>Add template</StudioButton>
      )}
    </div>
    <div ref={templateList} className="settings-production-templates" hidden={!templates.length}>
      {templates.length > 0 && <label className="studio-field">
        <span>Template to edit</span>
        <StudioSelect title="Template to edit" className="studio-input" value={activeTemplate?.id || ''} onChange={event => setSelectedTemplate(event.target.value)}>
          {templates.map(template => <option key={template.id} value={template.id}>{template.name || 'Untitled template'} · {template.stages.length} tasks</option>)}
        </StudioSelect>
      </label>}
      {templates.map(template => (
        <section className="settings-template" key={template.id} data-settings-template={template.id} hidden={template.id !== activeTemplate?.id}>
          <div className="settings-template-heading">
            <label className="studio-field">
              <span>Template name</span>
              <input className="studio-input" value={template.name} maxLength={120} onChange={event => updateTemplate(template.id, { name: event.target.value })} />
            </label>
            <StudioButton type="button" variant="icon" icon={Trash2} label={'Remove template ' + template.name} onClick={() => {
              changeNested('productionDefaults', 'templates', templates.filter(item => item.id !== template.id));
              if (values.productionDefaults.defaultTemplateId === template.id) changeNested('productionDefaults', 'defaultTemplateId', '');
            }} />
          </div>
          {template.stages.map((stage, index) => (
            <details className="settings-production-task" key={index} data-settings-stage={index} open={index === 0}>
              <summary>
                <span><strong>{stage.title || 'Untitled task'}</strong><small>{stage.category} · {stage.dueDays === 0 ? 'Final shoot day' : stage.dueDays + (stage.dueDays === 1 ? ' day' : ' days') + ' after the final shoot'}</small></span>
                <ChevronDown size={16} className="settings-production-task-chevron" aria-hidden="true" />
              </summary>
              <div className="settings-production-stage">
                <div className="settings-production-stage-fields">
                  <label className="studio-field">
                    <span>Task name</span>
                    <input className="studio-input" value={stage.title} maxLength={200} onChange={event => updateStage(template, index, { title: event.target.value })} />
                  </label>
                  <label className="studio-field">
                    <span>Deliverable</span>
                    <StudioSelect title="Deliverable" className="studio-input" value={stage.category} onChange={event => updateStage(template, index, { category: event.target.value })}>
                      {['Photos', 'Album', 'Traditional video', 'Cinematic video', 'Other'].map(value => <option key={value}>{value}</option>)}
                    </StudioSelect>
                  </label>
                  <label className="studio-field">
                    <span>Target days</span>
                    <input className="studio-input" type="number" min="0" max="730" value={stage.dueDays} onChange={event => updateStage(template, index, { dueDays: Number(event.target.value) })} />
                  </label>
                </div>
                <div className="settings-production-stage-actions">
                  <label className="settings-check">
                    <input type="checkbox" checked={stage.clientVisible} onChange={event => updateStage(template, index, { clientVisible: event.target.checked })} />Client visible
                  </label>
                  <StudioButton type="button" variant="icon" icon={Trash2}
                    label={'Remove stage ' + (index + 1) + ' from ' + template.name}
                    disabled={template.stages.length <= 1}
                    onClick={() => updateTemplate(template.id, { stages: template.stages.filter((_, i) => i !== index) })} />
                </div>
              </div>
            </details>
          ))}
          <StudioButton type="button" variant="outline" icon={Plus} size="sm" disabled={template.stages.length >= 30}
            onClick={() => {
              updateTemplate(template.id, { stages: [...template.stages, { title: 'New delivery task', category: 'Other', dueDays: 30, clientVisible: false }] });
              revealTemplate(template.id, template.stages.length);
            }}>Add task</StudioButton>
        </section>
      ))}
    </div>
  </SettingsGroup>;
  if (tab === 'client') return <>
    <SettingsGroup defaultOpen title="Client dashboard" description="Choose what clients can see in newly created smart links.">{[['showCrew', 'Assigned crew', 'Show crew names and roles.'], ['showProgress', 'Production progress', 'Show editing stages and client-facing updates.'], ['showDeliverables', 'Deliverable links', 'Show approved photo, album and video links.'], ['showPayments', 'Invoice & payment schedule', 'Show issued invoices and their payment schedules.'], ['allowChat', 'Client support chat', 'Allow messages through the shared project link.']].map(([key, label, description]) => toggle('clientLinkDefaults', key, label, description))}</SettingsGroup>
    <SettingsGroup title="Link lifetime" description="Control how long a new shared client link remains accessible.">{field('Shared link expires after (days)', 'linkExpiryDays', { type: 'number', min: 0, max: 3650, help: '0 keeps a link open until revoked. Separate from the quote acceptance deadline.' }, 'clientLinkDefaults')}<Help>Defaults are saved with new client documents. Manage an existing link’s expiry or revoke it from that document’s sharing controls.</Help></SettingsGroup>
  </>;
  return <SettingsConnections />;
}
