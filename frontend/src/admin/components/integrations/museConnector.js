export const accessLevels = {
  read: ['Read only', 'View leads, quotes, invoices, contacts, projects, tasks, crew, calendar events and financial summaries.'],
  write: ['Read and edit', 'Also create and edit leads, contacts, projects, tasks and draft quotes or invoices. Changes take effect immediately.'],
  send: ['Edit and request emails', 'Also request quote and invoice emails. You have 15 minutes to approve each send here.'],
};

// Use the same public API origin and fixed paths for the prompt and the download.
function specBase(specUrl) {
  let url;
  try { url = new URL(specUrl); } catch { return ''; }
  const base = url.origin + '/api/muse/v1/';
  return url.protocol === 'https:' && specUrl === base + 'openapi.json' ? base : '';
}

export function connectorDownloadUrl(specUrl) {
  const base = specBase(specUrl);
  return base && base + 'studio-x-os.json';
}

const checkInstructions = 'call only check_connection with {}. Do not access client data or make changes. Tell me whether the check succeeded.';
export const testPrompt = `Using the Studio X OS connector, ${checkInstructions}`;

export function setupPrompt(specUrl) {
  if (!specBase(specUrl)) return '';
  return `Create a private Custom Connector named Studio X OS using the OpenAPI specification at ${specUrl}. Use bearer authentication and ask me for the key only through your Secure Credentials Store. Never ask for it in chat or put it in a URL. After setup, ${checkInstructions}`;
}

export function requestStatus(request, now) {
  if (request.status === 'pending' && !(Date.parse(request.expiresAt) > now)) return 'expired';
  return request.status;
}

export function canApprove(request, connection, now) {
  const summary = request.summary;
  return requestStatus(request, now) === 'pending' && connection?.mode === 'send'
    && Date.parse(connection.expiresAt) > now && ['send_quote', 'send_invoice'].includes(request.tool)
    && [summary?.documentId, summary?.number, summary?.recipient, summary?.sender].every(value => typeof value === 'string' && value.trim())
    && Number.isFinite(summary.amount) && /^[A-Z]{3}$/.test(summary.currency) && typeof summary.terms === 'string';
}

export function emailTotal(summary) {
  if (!Number.isFinite(summary?.amount) || !/^[A-Z]{3}$/.test(summary.currency)) return 'Amount unavailable';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: summary.currency, currencyDisplay: 'code', maximumFractionDigits: 6,
  }).format(summary.amount);
}

export const deliveryWarning = 'Delivery is uncertain. Check the document’s delivery history before requesting another email.';

// Reconcile decisions with the server, even if the reply was lost. Never retry an email automatically.
export async function museAction(call, action, value) {
  let result, decisionFailed = false;
  if (action === 'approve' || action === 'reject') {
    try { await call('post', {}, `/requests/${encodeURIComponent(value)}/${action}`); }
    catch { decisionFailed = true; }
    result = await call('get');
  } else if (action === 'create') {
    result = await call('post', { mode: value });
    if (typeof result?.key !== 'string' || !result.key || result.connection?.mode !== value) throw new Error();
  } else if (action === 'revoke') {
    result = await call('delete');
    if (result?.connection !== null) throw new Error();
  } else result = await call('get');

  const { connection, requests, specUrl, emailReady } = result;
  if (!Array.isArray(requests) || (connection !== null && !Object.hasOwn(accessLevels, connection?.mode))) throw new Error();
  const decision = requests.find(item => item.id === value);
  let feedback = '';
  if (action === 'approve' && decision?.status === 'sent') feedback = 'Email sent.';
  else if (action === 'reject' && decision?.status === 'rejected') feedback = 'Email request rejected.';
  else if (action === 'revoke') feedback = 'Muse access revoked.';
  else if (decisionFailed && (!decision || decision.status === 'pending')) {
    feedback = action === 'approve' ? deliveryWarning : 'Rejection could not be confirmed. Check the updated request.';
  }
  return {
    status: { connection, requests, specUrl, emailReady: emailReady !== false },
    secret: action === 'create' ? result.key : null,
    feedback,
  };
}
