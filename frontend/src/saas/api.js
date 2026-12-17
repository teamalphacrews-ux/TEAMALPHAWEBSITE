import {clearLocalDrafts,draftScope} from '../offline/draftVault';
import {disconnectNativeDevice} from '../native/deviceFeatures';
import API from '../utils/apiConfig';
import { studioDeviceHeader } from '../utils/studioDevice.js';
import { queueLoginWelcome } from './loginWelcome';
import { isWorkspaceSession } from './workspaceValues';
import { requiresStudioSetup, STUDIO_SETUP_PATH } from './studioSetupAccess';
import { notifyNativeWorkspaceChanged } from '../native/nativeCapabilities';
export { workspaceId, isWorkspaceSession, roleLabel, statusLabel, safeDate, trialDaysLeft, planPrice } from './workspaceValues';

export async function saasRequest(path, { method = 'GET', body, signal, publicRequest = false, expectedToken, submitTicket = false } = {}) {
  const token = publicRequest ? null : localStorage.getItem('token');
  if (expectedToken !== undefined && expectedToken !== token) throw new Error('Your active studio changed. Reopen setup for this studio.');
  const startsSession = method === 'POST' && (
    ['/signup', '/login', '/email-code/login', '/oauth/complete', '/workspaces'].includes(path)
    || /^\/(?:invitations\/[^/]+\/accept|workspaces\/[^/]+\/switch)$/.test(path)
  );
  const response = await fetch(API + '/api/saas' + path, { method, signal, headers: {
    ...(startsSession ? studioDeviceHeader() : {}),
    ...(submitTicket && method === 'POST' && path === '/help/tickets' ? { 'X-Support-Action': 'submit-ticket' } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(data?.error || data?.msg || (response.status === 503 ? 'This service is not configured yet. Please try again later.' : 'We could not complete your request. Please retry.')), { status: response.status, code: data?.code, fieldErrors: data?.fieldErrors, step: data?.step });
  if (!data || typeof data !== 'object') throw new Error('The server returned an unexpected response. Please retry.');
  return data;
}
export async function openWorkspaceSession(value, { signIn = false } = {}) {
  if (!isWorkspaceSession(value)) throw new Error('The studio session could not be confirmed. Please sign in again.');
  let previous;try{previous=JSON.parse(localStorage.getItem('user')||'null');}catch{/* Invalid old session. */}
  const previousToken=localStorage.getItem('token');
  if (previousToken && previousToken !== value.token) {
    await clearLocalDrafts(draftScope(previous));
    await disconnectNativeDevice(previousToken);
    // A workspace switch replaces the token in this browser. Release its previous slot.
    fetch(API + '/api/studio/security/logout', { method: 'POST', keepalive: true,
      headers: { Authorization: 'Bearer ' + previousToken } }).catch(() => {});
  }
  localStorage.setItem('token', value.token);
  localStorage.setItem('user', JSON.stringify(value.user));
  notifyNativeWorkspaceChanged();
  queueLoginWelcome(signIn ? value.user : null);
  // Discard all requests, records and branding from the previous studio.
  window.location.assign(requiresStudioSetup(value.user) ? STUDIO_SETUP_PATH : '/admin');
}

let razorpayScript;
export function loadRazorpayCheckout() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  if (razorpayScript) return razorpayScript;
  razorpayScript = new Promise((resolve, reject) => {
    const script = document.createElement('script'); script.src = 'https://checkout.razorpay.com/v1/checkout.js'; script.async = true;
    const timeout = window.setTimeout(() => { script.remove(); razorpayScript = null; reject(new Error('Payment checkout took too long to load. Please retry.')); }, 20000);
    script.onload = () => { window.clearTimeout(timeout); if (window.Razorpay) resolve(window.Razorpay); else { razorpayScript = null; reject(new Error('Payment checkout could not load. Please retry.')); } };
    script.onerror = () => { window.clearTimeout(timeout); script.remove(); razorpayScript = null; reject(new Error('Payment checkout could not load. Check your connection and retry.')); };
    document.head.appendChild(script);
  });
  return razorpayScript;
}
