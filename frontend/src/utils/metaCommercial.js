import { messageDraft } from './metaInbox.js';

export function metaAccess(user, env = import.meta.env, protocol = globalThis.location?.protocol) {
  if (env?.DEV !== true || env.VITE_STUDIO_META_CONNECT !== 'true' || env.VITE_STUDIO_DEPLOYMENT !== 'commercial' ||
      env.VITE_META_CONNECT_SIMULATION === 'true' || protocol !== 'https:' ||
      user?.role !== 'admin' || user.isPreview || user.frozen || !(user._id || user.id) ||
      !(user.workspace?.id || user.workspace?._id)) return null;
  const role = user.workspaceRole || user.workspace.role;
  return ['owner', 'admin'].includes(role) ? role : null;
}

const connectionRoute = /^\/connection\/(begin|finish|cancel|disconnect)$/;
const threadRoute = /^\/threads\/[a-f0-9]{64}\/(send|read)$/;
const cursorFormat = /^\d{1,16}_[a-f0-9]{64}$/;
// The dedicated API emits fixed, user-facing messages. Never expose arbitrary
// exceptions from the SDK, transport or JSON parser.
class StudioResponseError extends Error {}
export const metaNotice = (error, fallback) => error instanceof StudioResponseError ? error.message : fallback;

export function commercialClient({ base, role, token }, browser = globalThis.window) {
  return async (path, body, signal) => {
    const allowed = body === undefined
      ? path === '/connection' || path === '/inbox' || /^\/inbox\?cursor=\d{1,16}_[a-f0-9]{64}$/.test(path)
      : threadRoute.test(path) || (role === 'owner' && connectionRoute.test(path));
    if (!allowed || !['owner', 'admin'].includes(role) || !token || browser.localStorage.getItem('token') !== token ||
        !base.startsWith('https://') || new URL(base).origin !== base) throw new Error('Check your studio sign-in and API settings.');
    const deadline = AbortSignal.timeout(60000);
    const response = await browser.fetch(base + '/api/studio-connect' + path, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await response.json();
    if (browser.localStorage.getItem('token') !== token || !result || result.simulation === true)
      throw new Error('The studio session changed. Refresh to continue.');
    if (!response.ok) throw new StudioResponseError(typeof result.message === 'string' && result.message.length <= 200
      ? result.message : 'WhatsApp is unavailable.');
    return result;
  };
}

export function connectionStatus(data) {
  if (data?.enabled !== true || typeof data.connected !== 'boolean' ||
      !['disconnected', 'pending', 'activating', 'active', 'attention'].includes(data.state) ||
      data.connected !== (data.state === 'active')) throw new Error('Unable to verify this WhatsApp connection.');
  return data;
}

export async function commercialInbox(api, user, pages, signal) {
  const threads = new Map(), seen = new Set();
  let cursor;
  for (let page = 0; page < pages; page++) {
    const data = await api(cursor ? '/inbox?cursor=' + cursor : '/inbox', undefined, signal);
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
      typeof draft?.text !== 'string') return null;
  return messageDraft({ version: draft.version, text: draft.text }, thread, now, []);
}
