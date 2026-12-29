/** No secrets or SDKs belong here. Normal builds keep the existing WhatsApp page. */
export function simulationAllowed(env, hostname) {
  return env?.DEV === true && env.VITE_META_CONNECT_SIMULATION === 'true' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
}

const session = () => typeof document !== 'undefined' && document.getElementById('root')?.dataset?.session;
export const localMetaInbox = typeof window !== 'undefined' &&
  simulationAllowed(import.meta.env, window.location.hostname) && /^[a-f0-9]{48}$/.test(session());

export async function localRequest(method, path, body) {
  if (!localMetaInbox || !/^[a-f0-9]{48}$/.test(session()) || !/^\/(inbox(\?cursor=[a-zA-Z0-9_-]+)?|campaigns|media\/(grant|preview)|connection(\/(begin|finish|disconnect))?|threads\/[a-zA-Z0-9_-]+\/(action|send|client-preview))$/.test(path)) {
    throw new Error('The local inbox is unavailable.');
  }
  const response = await fetch('/api/studio-connect' + path, {
    method, mode: 'same-origin', credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { 'X-Demo-Session': session(), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Check your permissions and try again.');
  return result;
}

export function filterThreads(threads, search, filter, now) {
  const term = search.trim().toLocaleLowerCase();
  return threads.filter(t => {
    const match = [t.name, t.phone, t.participant, t.client?.city, ...(t.labels || [])]
      .some(value => typeof value === 'string' && value.toLocaleLowerCase().includes(term));
    if (!match) return false;
    if (filter === 'Unread') return t.unread > 0;
    if (filter === 'Priority') return !!t.client?.priority;
    if (filter === 'Unassigned') return !t.assignee;
    if (filter === 'Failed') return t.messages.some(m => m.status === 'failed');
    if (filter === 'Snoozed') return t.snoozeUntil > now;
    if (filter === 'Due') return t.status !== 'resolved' && [t.reminderAt, t.snoozeUntil].some(time => time > 0 && time <= now);
    if (filter === 'Resolved') return t.status === 'resolved';
    return true;
  });
}

// Display only. The server is authoritative at compose and dispatch time.
export function replyState(thread, now) {
  if (thread.identityReview) return { allowed: false, label: 'Review client identity', blocked: true };
  if (thread.blocked) return { allowed: false, label: 'Client opted out', blocked: true };
  if (thread.status === 'resolved') return { allowed: false, label: 'Reopen to reply', blocked: true };
  const minutes = Math.ceil((thread.windowUntil - now) / 60000);
  if (!(minutes > 0)) return { allowed: false, label: 'Approved template required' };
  return { allowed: true, label: 'Reply window · ' + (minutes >= 60 ? Math.floor(minutes / 60) + 'h ' : '') + minutes % 60 + 'm' };
}

export function messageDraft(draft, thread, now, templates) {
  const policy = replyState(thread, now);
  if (policy.blocked || draft.version !== thread.version) return null;
  if (draft.media) {
    const m = draft.media;
    if (!policy.allowed || m.expiresAt <= now || draft.template || !m.grantId || !m.caption || !m.simulation) return null;
    return { text: m.caption, mediaGrant: m.grantId, version: thread.version };
  }
  if (draft.template) {
    const t = templates.find(item => item.name === draft.template.name && item.language === draft.template.language);
    if (!t || t.status.toLowerCase() !== 'approved' || t.body !== draft.template.body || /{{/.test(t.body)) return null;
    return { text: t.body, template: { name: t.name, language: t.language, parameters: [] }, version: thread.version };
  }
  if (!policy.allowed || !draft.text?.trim() || draft.text.length > 4096) return null;
  return { text: draft.text.trim(), version: thread.version, ...(draft.replyTo ? { replyTo: draft.replyTo } : {}) };
}

export function campaignAudience(threads, now = 0) {
  return threads.filter(t => t.consent?.marketing === true && !t.blocked && !t.identityReview && !t.handoff && !(t.snoozeUntil > now) && t.status === 'open');
}

export function previewAttachment(grant, asset, now) {
  const types = { document: ['application/pdf'], image: ['image/png', 'image/jpeg', 'image/webp'] };
  if (!grant?.simulation || !asset?.simulation || !grant.grantId ||
      grant.type !== asset.type || !Object.hasOwn(types, asset.type) || !types[asset.type].includes(asset.mimeType) ||
      grant.mimeType !== asset.mimeType || grant.filename !== asset.filename ||
      !Number.isSafeInteger(grant.expiresAt) || grant.expiresAt <= now || asset.expiresAt !== grant.expiresAt ||
      !asset.dataUrl?.startsWith('data:' + asset.mimeType + ';base64,') ||
      !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > 65536 || grant.size !== asset.size || grant.caption !== asset.caption ||
      typeof asset.caption !== 'string' || !asset.caption.trim()) {
    throw new Error('The simulated file is unavailable or expired.');
  }
  return { ...asset, grantId: grant.grantId };
}

// Re-read the requested pages on refresh. Advancing rows can overlap page
// boundaries. Never carry a row across a change of studio, user or sender.
export async function readInboxPages(api, pages = 1) {
  const first = await api('GET', '/inbox');
  if (first?.simulation !== true || !first.studio?.id || !first.actor?.id || !first.connection || !Array.isArray(first.threads)) {
    throw new Error('The demo inbox is unavailable for this account.');
  }
  const threads = new Map(first.threads.map(t => [t.id, t]));
  let cursor = first.nextCursor;
  const seen = new Set();
  for (let i = 1; i < pages && cursor; i++) {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cursor) || seen.has(cursor)) throw new Error('Refresh the conversation list.');
    seen.add(cursor);
    const next = await api('GET', '/inbox?cursor=' + encodeURIComponent(cursor));
    if (next?.simulation !== true || next.studio?.id !== first.studio.id || next.actor?.id !== first.actor.id ||
        next.actor.owner !== first.actor.owner || next.connection?.displayPhone !== first.connection.displayPhone ||
        next.connection?.connected !== first.connection.connected || !Array.isArray(next.threads)) {
      throw new Error('The workspace changed. Refresh to review the latest messages.');
    }
    for (const thread of next.threads) if (!threads.has(thread.id)) threads.set(thread.id, thread);
    cursor = next.nextCursor;
  }
  return { ...first, threads: Array.from(threads.values()), nextCursor: cursor };
}

// Drafts survive a new message, but confirmations only survive while the
// reviewed client, sender, actor, wedding and version are all still current.
export function conversationKey(data, thread) {
  return JSON.stringify([data?.studio.id, data?.actor.id, data?.actor.owner, data?.connection.displayPhone,
    data?.connection.connectedAt, thread?.sender, thread?.id, thread?.participant, thread?.client?.id]);
}

export function reviewKey(data, thread) {
  return JSON.stringify([conversationKey(data, thread), thread.version, thread.phone, thread.name, thread.client]);
}

const versioned = new Set(['quote', 'accept', 'advance', 'edit', 'deliver', 'link', 'revokeLink', 'remind', 'consent']);
export function threadAction(data, thread, action, fields = {}, reviewed) {
  if (!versioned.has(action)) return { ...fields, action };
  if (!Number.isSafeInteger(thread.version) || thread.version < 0 ||
      (reviewed !== undefined && reviewed !== reviewKey(data, thread))) return null;
  return { ...fields, action, version: thread.version };
}
