import { ShieldCheck } from 'lucide-react';

const missing = {
  workspace: 'an active paid workspace',
  webhook: 'a signed webhook',
  sender: 'a dedicated WhatsApp Business sender',
  template: 'the authentication template name and ID',
  key: 'a private verification key',
};
const outcomes = {
  sender: 'Could not verify the sender. Ask your administrator to check the business account, number and permissions.',
  missing: 'No matching template. Ask your administrator to check the template ID, name and language.',
  unapproved: 'Meta has not approved this template. Check its current status in WhatsApp Manager.',
  ineligible: 'Use an authentication template with a copy-code button. Omit the footer or use a five-minute expiry.',
  unavailable: 'Could not check the template. Check permissions or try again later.',
  approved: 'Sender and authentication template verified. Delivery still depends on the recipient and provider.',
};

export default function WhatsAppApprovalStatus({ status, telnyx, busy, checking, verify }) {
  if (telnyx) return <details className="sx-wa-approval">
    <summary><ShieldCheck size={17} aria-hidden /> Document verification <span>Meta Cloud API only</span></summary>
    <p>Studio X OS can send automated updates through Telnyx. One-time codes for quotes and contracts require a direct Meta Cloud API connection.</p>
    <p>Existing links keep their verification requirements. Contact your administrator if a client needs a code.</p>
  </details>;
  if (!status || !Array.isArray(status.missing)) return null;
  const required = status.quote || status.contract;
  const blocked = status.missing.length > 0;
  const health = blocked ? 'Setup needed' : !status.result ? 'Check template' :
    status.result === 'approved' ? 'Template verified' : 'Needs attention';
  return <details className="sx-wa-approval">
    <summary><ShieldCheck size={17} aria-hidden /> Document verification
      <span>{required ? health : 'Off'}</span></summary>
    <p>Clients request a one-time WhatsApp code after reviewing the document. Your administrator configures each requirement separately from reminders.</p>
    <ul>
      <li>New quotes <strong>{status.quote ? 'Required' : 'Off'}</strong></li>
      <li>New contracts <strong>{status.contract ? 'Required' : 'Off'}</strong></li>
    </ul>
    {blocked ? <p>Ask your administrator to configure {new Intl.ListFormat('en', { type: 'conjunction' }).format(
      status.missing.map(issue => missing[issue] || 'the verification service'))}. Refresh after setup.</p> : <>
      <p>Check the approved copy-code template before enabling either requirement. This check sends no messages and changes no settings.</p>
      <button type="button" className="studio-button small" disabled={busy} onClick={verify}>
        {checking ? 'Checking…' : 'Check authentication template'}
      </button>
      {status.result && <p role={status.result === 'approved' ? 'status' : 'alert'}>
        {outcomes[status.result] || outcomes.unavailable}
        {status.checkedAt && ' Checked ' + new Date(status.checkedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) + '.'}
      </p>}
    </>}
    <p>Use the primary contact’s email and international phone number. Existing links keep their requirements. Phone changes and STOP can prevent signing.</p>
  </details>;
}
