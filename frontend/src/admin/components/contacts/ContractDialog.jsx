import { useState } from 'react';
import { Copy, Download, FileSignature } from 'lucide-react';
import toast from 'react-hot-toast';
import StudioButton from '../common/StudioButton';
import { WorkspaceDialog, WorkspaceField } from '../operations/WorkspaceUI';
import { recordError, useWorkspaceData, workspaceRequest } from '../operations/workspaceData';
import { downloadContract } from '../../../utils/contractCopy';
import './contractDialog.css';

const path = '/api/contact-documents/contracts';
const when = value => new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

function ContractRecord({ record, onClose, onSaved, manage }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const info = record.agreement;
  const withdraw = async () => {
    if (busy || !confirm) return;
    setBusy(true);
    try {
      await workspaceRequest('post', path + '/' + record._id + '/withdraw', { confirm, digest: info.digest });
      toast.success('Contract withdrawn from the Smart Link');
      onSaved();
    } catch (err) { setError(recordError(err)); }
    finally { setBusy(false); }
  };
  return <WorkspaceDialog title={record.title} onClose={onClose} busy={busy} error={error}
    onSubmit={event => event.preventDefault()} footer={<>
      {record.status !== 'Withdrawn' && <StudioButton type="button" icon={Download} disabled={busy}
        onClick={() => downloadContract({ ...record, ...info })}>Save copy</StudioButton>}
      <StudioButton type="button" variant="primary" onClick={onClose} disabled={busy}>Done</StudioButton>
    </>}>
    <div className="workspace-wide sx-contract">
      <strong>{[record.status, info.quoteNumber, 'Version ' + info.version].filter(Boolean).join(' · ')}</strong>
      <p className="studio-muted">Published {when(info.publishedAt)}</p>
      <div className="sx-contract-terms">{record.content}</div>
      {info.signedAt && <>
        <strong>Signed by {info.signedBy}</strong>
        <p>{info.consent}</p>
        <p className="studio-muted">{[info.verification, info.verifiedEmail, when(info.signedAt)].filter(Boolean).join(' · ')}</p>
        <small>Version reference {info.digest}</small>
      </>}
      {info.withdrawnAt && <p>Withdrawn {when(info.withdrawnAt)}</p>}
      {manage && record.status === 'Pending' && <>
        <p>Available on the accepted quote’s Smart Link. Signing requires a code sent to the linked {info.whatsappApproval ? 'WhatsApp number' : 'email address'}.</p>
        {confirm && <p role="alert">This removes the contract from the Smart Link and cancels outstanding codes. The studio keeps a copy.</p>}
        <StudioButton type="button" variant="destructive" loading={busy} onClick={confirm ? withdraw : () => setConfirm(true)}>
          {confirm ? 'Confirm withdrawal' : 'Withdraw contract'}
        </StudioButton>
      </>}
    </div>
  </WorkspaceDialog>;
}

function ContractEditor({ record, onClose, onSaved, contact, projectId, quotations }) {
  const { data: [library], error: loadError, reload } = useWorkspaceData([path + '/templates']);
  const [title, setTitle] = useState(record?.title || 'Photography agreement');
  const [content, setContent] = useState(record?.content || '');
  const [templateId, setTemplateId] = useState('');
  const [mode, setMode] = useState('edit');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const templates = library?.templates || [];
  const template = templates.find(t => t._id === templateId);
  const choices = quotations.filter(q => q.status === 'Accepted' && String(q.contactId) === contact._id);
  const [quoteId, setQuoteId] = useState(choices.length === 1 ? choices[0]._id : '');
  const quote = choices.find(q => q._id === quoteId);
  const recipient = contact.email?.trim().toLowerCase();
  const whatsapp = library?.whatsappVerification === true;
  const ready = whatsapp ? contact.phone?.trim() : library?.emailReady;
  const canPublish = !!(quote && recipient && ready && title.trim() && content.trim());
  const saving = mode === 'template';
  const publishing = mode === 'publish';
  const deleting = mode === 'remove';
  const go = next => { setError(''); setMode(next); };
  const submit = async event => {
    event.preventDefault();
    if (busy || (publishing && !canPublish)) return;
    setBusy(true);
    setError('');
    const draft = { title, content, type: 'Contract', contactId: contact._id, studioProjectId: projectId };
    try {
      if (saving || deleting) {
        if (deleting) {
          await workspaceRequest('delete', path + '/templates/' + templateId);
          setTemplateId('');
        } else {
          const entry = await workspaceRequest('post', path + '/templates', { title, content });
          setTemplateId(entry._id);
        }
        toast.success(deleting ? 'Template removed' : 'Template saved');
        await reload();
        go('edit');
      } else {
        if (publishing) {
          await workspaceRequest('post', path + '/publish', {
            ...draft, quoteId, recipient, confirm: true, draftId: record?._id, updatedAt: record?.updatedAt,
            ...(whatsapp && { whatsappVerification: true, recipientPhone: contact.phone }),
          });
        } else {
          await workspaceRequest(record ? 'patch' : 'post', '/api/contact-documents' + (record ? '/' + record._id : ''), draft);
        }
        toast.success(publishing ? 'Contract published on the Smart Link' : 'Contract draft saved');
        onSaved();
      }
    } catch (err) { setError(recordError(err)); }
    finally { setBusy(false); }
  };
  const heading = saving ? 'Save reusable template' : deleting ? 'Remove template' : publishing ? 'Review before publishing' : 'Project contract';
  return <WorkspaceDialog key={mode} title={heading} busy={busy}
    onClose={mode === 'edit' ? onClose : () => go('edit')} error={error} onSubmit={submit}
    submitLabel={saving ? 'Save template' : deleting ? 'Remove template' : publishing ? 'Publish contract' : 'Save draft'}>
    <div className="workspace-wide sx-contract">
      {mode === 'edit' ? <>
        {loadError && <p role="alert">{loadError} <button type="button" onClick={reload}>Retry</button></p>}
        {templates.length > 0 && <>
          <WorkspaceField label="Studio template" name="template" value={templateId}
            options={[{ value:'', label:'Choose a template' }, ...templates.map(t => ({value:t._id, label:t.title}))]}
            onChange={(_, id) => setTemplateId(id)} />
          {template && <div className="sx-contract-actions">
            <StudioButton type="button" size="sm" disabled={busy} onClick={() => { setTitle(template.title); setContent(template.content); }}>
              {content ? 'Replace draft text' : 'Use template'}
            </StudioButton>
            <StudioButton type="button" variant="ghost" size="sm" disabled={busy} onClick={() => go('remove')}>Remove template</StudioButton>
          </div>}
        </>}
        <WorkspaceField label="Contract title" name="title" required value={title} onChange={(_, value) => setTitle(value)} />
        <label className="studio-field"><span>Terms</span>
          <textarea className="studio-input" rows={7} maxLength={50000} value={content}
            placeholder="Include scope, dates, payment terms, delivery and cancellation details."
            onChange={event => setContent(event.target.value)} />
        </label>
        <StudioButton type="button" variant="ghost" size="sm" icon={Copy} disabled={busy || !content.trim() || !title.trim()}
          onClick={() => go('template')}>Save as template</StudioButton>
        <div className="sx-contract-target">
          <strong>Request a signature</strong>
          <p>Drafts stay private. Publish to an accepted quote’s Smart Link when the terms are ready.</p>
          {choices.length ? <WorkspaceField label="Accepted quote" name="quote" value={quoteId}
            options={[{ value:'', label:'Select a quote' }, ...choices.map(q => ({value:q._id,label:[q.documentNumber,q.title].filter(Boolean).join(' · ')}))]}
            onChange={(_, value) => setQuoteId(value)} /> : <p>First link an accepted quote for the primary client.</p>}
          {whatsapp && <p>Signing requires the primary client’s matching email and WhatsApp number with country code.</p>}
          {library && !whatsapp && !library.emailReady && <p>Outgoing studio email must be configured to verify signatures.</p>}
          {choices.length > 0 && (whatsapp || library?.emailReady) && <StudioButton type="button" icon={FileSignature}
            disabled={busy || !canPublish} onClick={() => go('publish')}>Review for signing</StudioButton>}
        </div>
      </> : <>
        <strong>{deleting ? template?.title : title}</strong>
        <div className="sx-contract-terms">{deleting ? template?.content : content}</div>
        {publishing ? <>
          <strong>{quote?.documentNumber || quote?.title} · {recipient}</strong>
          {whatsapp && <p>Confirm the client’s WhatsApp number <strong>{contact.phone}</strong> before publishing.</p>}
          <p>Anyone with this Smart Link can read the published terms. Signing codes go to the {whatsapp ? 'WhatsApp number' : 'email address'} above only when requested.</p>
          <p>To make changes, withdraw the pending version first. Signed versions are locked.</p>
        </> : <p>{deleting ? 'Removing the template leaves existing contracts and drafts unchanged.' : 'This stores the displayed title and text for reuse across projects. Remove any client details before saving.'}</p>}
      </>}
    </div>
  </WorkspaceDialog>;
}
export default function ContractDialog(props) {
  return props.record?.agreement ? <ContractRecord {...props} /> : <ContractEditor {...props} />;
}
