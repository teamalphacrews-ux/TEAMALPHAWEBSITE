import { messageDraft, replyState } from './metaInbox.js';

// A public build flag selects the UI only. The authenticated API determines
// which studio is eligible, checks the owner and verifies all assets with Meta.
export function subscriberBuild(env = import.meta.env, origin = globalThis.location?.origin) {
  if (env?.VITE_STUDIO_META_ROLLOUT !== 'subscribers' || env.PROD !== true || env.DEV !== false ||
      env.VITE_STUDIO_META_CONNECT !== 'true' || env.VITE_STUDIO_DEPLOYMENT !== 'commercial' ||
      env.VITE_META_CONNECT_SIMULATION === 'true' || !origin || env.VITE_SITE_ORIGIN !== origin) return false;
  try {
    return [origin, env.VITE_API_URL || origin].every(value => {
      const url = new URL(value);
      return url.protocol === 'https:' && url.origin === value;
    });
  } catch { return false; }
}

export function metaAccess(user, env = import.meta.env, protocol = globalThis.location?.protocol, origin = globalThis.location?.origin) {
  if ((env?.DEV !== true && !subscriberBuild(env, origin)) ||
      (env.DEV === true && env.VITE_STUDIO_META_ROLLOUT) ||
      env.VITE_STUDIO_META_CONNECT !== 'true' || env.VITE_STUDIO_DEPLOYMENT !== 'commercial' ||
      env.VITE_META_CONNECT_SIMULATION === 'true' || protocol !== 'https:' ||
      user?.role !== 'admin' || user.isPreview || user.frozen || !(user._id || user.id) ||
      !(user.workspace?.id || user.workspace?._id)) return null;
  const role = user.workspaceRole || user.workspace.role;
  return ['owner', 'admin'].includes(role) ? role : null;
}

export function metaUnavailable(user) {
  if (user?.isPreview) return 'Preview workspaces cannot link a WhatsApp account.';
  if (user?.frozen) return 'This workspace is read-only. A studio owner with write access can manage connections.';
  if ((user?.workspaceRole || user?.workspace?.role) !== 'owner') return 'Only your studio owner can set up the direct inbox.';
  return 'Direct signup is off on this site. You can still open WhatsApp Web for manual chats.';
}

const connectionRoute = /^\/connection\/(begin|finish|cancel|disconnect)$/;
const threadRoute = /^\/threads\/[a-f0-9]{64}\/(send|read)$/;
const downloadRoute = /^\/threads\/[a-f0-9]{64}\/media\/[a-f0-9]{64}$/;
const cursorFormat = /^\d{1,16}_[a-f0-9]{64}$/;
// The dedicated API emits fixed, user-facing messages. Never expose arbitrary
// exceptions from the SDK, transport or JSON parser.
class StudioResponseError extends Error {}
export const metaNotice = (error, fallback) => error instanceof StudioResponseError ? error.message : fallback;

export function commercialClient({ base, role, token, subscriber = false, studioId }, browser = globalThis.window) {
  return async (path, body, signal) => {
    const allowed = body === undefined
      ? path === '/connection' || path === '/templates' || downloadRoute.test(path) ||
        path === '/inbox' || /^\/inbox\?cursor=\d{1,16}_[a-f0-9]{64}$/.test(path)
      : threadRoute.test(path) || (role === 'owner' && connectionRoute.test(path));
    if (typeof path !== 'string' || !allowed || !['owner', 'admin'].includes(role) || !token || browser.localStorage.getItem('token') !== token ||
        !base.startsWith('https://') || new URL(base).origin !== base) throw new Error('Check your studio sign-in and API settings.');
    const deadline = AbortSignal.timeout(60000);
    const response = await browser.fetch(base + '/api/studio-connect' + path, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (path === '/connection' && response.status === 404)
      throw new StudioResponseError('The direct inbox is unavailable for this studio. Ask StudioXOS support to check access.');
    const result = await response.json();
    if (signal?.aborted || browser.localStorage.getItem('token') !== token || !result || result.simulation === true)
      throw new Error('The studio session changed. Refresh to continue.');
    if (!response.ok) throw new StudioResponseError(typeof result.message === 'string' && result.message.length <= 200
      ? result.message : 'WhatsApp is unavailable.');
    if (path === '/connection' || connectionRoute.test(path)) {
      if ((result.subscriberMode === true) !== subscriber ||
          (subscriber && (!studioId || result.studioId !== studioId ||
            (path === '/connection/begin' && (result.appId !== '1811603889901647' ||
              result.version !== 'v5' || result.mode !== 'coexistence'))))) {
        throw new StudioResponseError('The WhatsApp setup does not match this studio. Refresh before continuing.');
      }
    }
    return result;
  };
}

export function connectionStatus(data) {
  if (data?.enabled !== true || typeof data.connected !== 'boolean' ||
      !['disconnected', 'pending', 'activating', 'active', 'attention'].includes(data.state) ||
      data.connected !== (data.state === 'active')) throw new Error('Unable to verify this WhatsApp connection.');
  return data;
}

// The revision comes from the connection the owner reviewed, never a later replacement.
export function disconnectBody(connection, owner, revision) {
  if (owner !== true || connection.canDisconnect !== true || !['active', 'attention'].includes(connection.state) ||
      typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision) || revision !== connection.disconnectRevision)
    return null;
  return { revision };
}

export async function commercialInbox(api, user, pages, signal, connection) {
  const subscriber = connection?.subscriberMode === true;
  const revision = connection?.connectionRevision;
  if (subscriber && (connection.connected !== true || connection.canReadInbox !== true ||
      connection.studioId !== (user.workspace.id || user.workspace._id) ||
      typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision))) {
    throw new StudioResponseError('Refresh status to verify your WhatsApp connection.');
  }
  const threads = new Map(), seen = new Set();
  let cursor;
  for (let page = 0; page < pages; page++) {
    const data = await api(cursor ? '/inbox?cursor=' + cursor : '/inbox', undefined, signal);
    // The same studio can reconnect the same number under a new grant
    // between pages. Never combine that snapshot with an earlier connection.
    if (data?.connectionRevision !== (subscriber ? revision : undefined))
      throw new StudioResponseError('The WhatsApp connection changed. Refresh status before continuing.');
    if (data?.simulation !== false || data.studio?.id !== (user.workspace.id || user.workspace._id) ||
        data.actor?.id !== (user._id || user.id) ||
        data.actor.owner !== ((user.workspaceRole || user.workspace.role) === 'owner') || !Array.isArray(data.threads))
      throw new Error('The workspace changed. Refresh WhatsApp.');
    for (const thread of data.threads) {
      if (!/^[a-f0-9]{64}$/.test(thread?.id) || !Array.isArray(thread.messages)) throw new Error('Invalid conversation.');
      if (!threads.has(thread.id)) threads.set(thread.id, thread);
    }
    cursor = data.nextCursor;
    if (!cursor) break;
    if (typeof cursor !== 'string' || !cursorFormat.test(cursor) || seen.has(cursor)) throw new Error('Invalid inbox cursor.');
    seen.add(cursor);
  }
  return { rows: Array.from(threads.values()), more: Boolean(cursor) };
}

export function replyBody(thread, draft, canSend, now = Date.now()) {
  if (canSend !== true || thread?.blocked !== false || thread.identityReview !== false ||
      !Number.isSafeInteger(thread.windowUntil) || !Number.isSafeInteger(thread.version) || thread.version < 0 ||
      typeof draft?.text !== 'string' || draft.template != null || draft.attachment != null) return null;
  return messageDraft({ version: draft.version, text: draft.text }, thread, now, []);
}


const control = /[\p{Cc}\u2028-\u202e\u2066-\u2069]/u;
const mediaTypes = {
  'image/jpeg': /\.jpe?g$/i,
  'image/png': /\.png$/i,
  'application/pdf': /\.pdf$/i,
  'video/mp4': /\.mp4$/i,
  'audio/mpeg': /\.mp3$/i,
};
export const acceptedMedia = Object.keys(mediaTypes).join(',');
const maxFile = 5 * 1024 * 1024;
const safeName = (name, mime) => typeof name === 'string' && name.length <= 120 && name === name.trim() &&
  !name.startsWith('.') && !control.test(name) && !/[\p{Cf}<>:"/\\|?*]/u.test(name) && typeof mime === 'string' &&
  Object.hasOwn(mediaTypes, mime) && mediaTypes[mime].test(name);

function matchesHeader(bytes, mime) {
  const starts = (...values) => values.every((value, i) => bytes[i] === value);
  switch (mime) {
    case 'application/pdf': return starts(37, 80, 68, 70, 45);
    case 'image/jpeg': return starts(255, 216, 255);
    case 'image/png': return starts(137, 80, 78, 71, 13, 10, 26, 10);
    case 'video/mp4': return bytes.length >= 12 && String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp' &&
      /^(isom|iso[2-9]|mp4[12]|avc1|M4V |dash)$/.test(String.fromCharCode(...bytes.slice(8, 12)));
    case 'audio/mpeg': return starts(73, 68, 51) || (bytes[0] === 255 && (bytes[1] & 0xe6) === 0xe2);
    default: return false;
  }
}

// The file stays in memory until the user explicitly submits it. Never use
// a provider URL or decode untrusted content into a live document or preview.
export async function prepareAttachment(file) {
  if (!safeName(file?.name, file?.type) || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > maxFile)
    throw new Error('Unsupported file.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length !== file.size || !matchesHeader(bytes, file.type)) throw new Error('Invalid file.');
  // Each non-final base64 chunk must end on a three-byte boundary.
  const chunk = 3 * 8192;
  let data = '';
  for (let i = 0; i < bytes.length; i += chunk)
    data += btoa(String.fromCharCode(...bytes.subarray(i, i + chunk)));
  return { mime: file.type, filename: file.name, data };
}

export function downloadAttachment(input, doc = document, urls = URL) {
  const { filename, mime, data } = input || {};
  if (!safeName(filename, mime) || typeof data !== 'string' || data.length > Math.ceil(maxFile / 3) * 4)
    throw new Error('Invalid attachment.');
  const raw = atob(data);
  if (raw.length > maxFile || btoa(raw) !== data) throw new Error('Invalid file encoding.');
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  if (!matchesHeader(bytes, mime)) throw new Error('Invalid file.');
  const link = doc.createElement('a');
  link.download = filename;
  link.rel = 'noopener noreferrer';
  const url = urls.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  try {
    link.href = url;
    doc.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => urls.revokeObjectURL(url), 1000);
  }
}

function currentThread(thread, connection, version) {
  return connection?.canSend === true && thread?.identityReview === false && thread.blocked === false &&
    Number.isSafeInteger(thread.windowUntil) && thread.windowUntil >= 0 &&
    Number.isSafeInteger(version) && version >= 0 && version === thread.version;
}

export function fileBody(thread, connection, version, attachment, caption, now = Date.now()) {
  if (!currentThread(thread, connection, version) || connection.canMedia !== true || !replyState(thread, now).allowed ||
      !safeName(attachment?.filename, attachment?.mime) || typeof attachment.data !== 'string' || !attachment.data ||
      attachment.data.length > Math.ceil(maxFile / 3) * 4 || typeof caption !== 'string' || caption.length > 1024 ||
      control.test(caption.replace(/\n/g, '')) ||
      (caption && attachment.mime === 'audio/mpeg')) return null;
  const { mime, filename, data } = attachment;
  return { version, attachment: { mime, filename, data, ...(caption.trim() && { caption: caption.trim() }) } };
}

// Meta approves each language separately. The server checks approval again
// and compares the exact body before dispatch. The browser can only choose
// positional fields from the fetched catalog, never submit an arbitrary URL.
export function templateCatalog(result) {
  const items = result?.templates;
  if (!Array.isArray(items) || items.length > 500) throw new Error('Invalid catalog.');
  const seen = new Set();
  return items.map(item => {
    const { name, language, body, parameters } = item || {};
    if (typeof name !== 'string' || !/^[a-z0-9_]{1,512}$/.test(name) || typeof language !== 'string' ||
        !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language) || typeof body !== 'string' || !body.trim() || body.length > 1024 ||
        control.test(body.replace(/\n/g, '')) ||
        !Number.isInteger(parameters) || parameters < 0 || parameters > 10 || seen.has(name + ':' + language) ||
        (item.status != null && item.status !== 'APPROVED') || (item.category != null && item.category !== 'UTILITY'))
      throw new Error('Invalid template.');
    let count = 0;
    const literal = body.replace(/\{\{(\d+)\}\}/g, (token, n) => n === String(++count) ? '' : token);
    if (/[{}]/.test(literal) || count !== parameters)
      throw new Error('Invalid template parameters.');
    seen.add(name + ':' + language);
    return { name, language, body, parameters };
  });
}

export function templatePreview(body, values) {
  return body.replace(/\{\{(\d+)\}\}/g, (token, n) => values[n - 1]?.trim() || token);
}

export const consentSources = Object.freeze({
  whatsapp: 'Message in this chat', booking_form: 'Booking form', enquiry_form: 'Enquiry form',
  client_portal: 'Client portal', signed_agreement: 'Signed agreement',
});
export const consentPurposes = Object.freeze({
  booking: 'Booking', appointment: 'Appointment', billing: 'Billing', project: 'Project status',
  gallery: 'Gallery', delivery: 'Delivery',
});

export function eligibleConsentMessage(message, now) {
  return message?.direction === 'in' && message.origin === 'live' && message.kind === 'text' &&
    message.status === 'received' && typeof message.text === 'string' && !!message.text.trim() &&
    message.text !== '[text]' && typeof message.id === 'string' && /^[a-f0-9]{64}$/.test(message.id) &&
    Number.isSafeInteger(message.at) && message.at >= 1e12 && message.at <= now;
}

export function validTemplateValues(template, values) {
  return !!template && Array.isArray(values) && values.length === template.parameters &&
    Array.from(values).every(s => typeof s === 'string' && !!s.trim() && s.length <= 256 &&
      !control.test(s) && !/[{}]| {4}/.test(s)) && templatePreview(template.body, values).length <= 4096;
}

export function templateBody(thread, connection, version, template, values, consent, evidence, now = Date.now()) {
  if (!currentThread(thread, connection, version) || connection.canTemplates !== true ||
      thread.status === 'resolved' || consent !== true || !validTemplateValues(template, values) ||
      !evidence || Object.getPrototypeOf(evidence) !== Object.prototype) return null;
  const { source, purpose, obtainedAt, messageId } = evidence;
  const linked = source === 'whatsapp';
  const fields = ['source', 'purpose', 'obtainedAt', ...(linked ? ['messageId'] : [])];
  if (Object.keys(evidence).length !== fields.length || !fields.every(k => Object.hasOwn(evidence, k)) ||
      typeof source !== 'string' || !Object.hasOwn(consentSources, source) ||
      typeof purpose !== 'string' || !Object.hasOwn(consentPurposes, purpose) ||
      !Number.isSafeInteger(obtainedAt) || obtainedAt < 1e12 || obtainedAt > now) return null;
  if (linked && !thread.messages?.some(m =>
    eligibleConsentMessage(m, now) && m.id === messageId && m.at === obtainedAt)) return null;
  const { name, language, body } = template;
  const parameters = values.map(value => value.trim());
  return { version, template: { name, language, body, parameters, consent: true,
    evidence: { source, purpose, obtainedAt, ...(linked && { messageId }) } } };
}
