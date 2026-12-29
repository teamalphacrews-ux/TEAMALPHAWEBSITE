import test from 'node:test';
import assert from 'node:assert/strict';
import { filterThreads, localRequest, messageDraft, replyState, simulationAllowed } from '../src/utils/metaInbox.js';

const now = 1780000000000;
const client = {
  id: 'a', name: 'Maya', phone: '', participant: 'IN.abcdef', version: 4, windowUntil: now + 1000,
  status: 'open', unread: 2, assignee: 'owner', client: { city: 'Bengaluru', priority: true },
  labels: ['Summer'], messages: [{ status: 'sent', id: 'in1' }],
};
const template = { status: 'APPROVED', name: 'studio_receipt', language: 'en', body: 'Your receipt is available.' };

test('simulation gate requires both explicit dev opt-in and an exact loopback host', async () => {
  const env = { DEV: true, VITE_META_CONNECT_SIMULATION: 'true' };
  assert.equal(simulationAllowed(env, '127.0.0.1'), true);
  assert.equal(simulationAllowed(env, '[::1]'), true);
  assert.equal(simulationAllowed(env, 'localhost.example.test'), false);
  assert.equal(simulationAllowed({ ...env, DEV: false }, 'localhost'), false);
  assert.equal(simulationAllowed({ DEV: true }, 'localhost'), false);
  await assert.rejects(localRequest('GET', '/inbox'), /unavailable/);
  await assert.rejects(localRequest('GET', '//example.test'), /unavailable/);
});

test('filters use scoped contacts, supported IDs, labels, operational state and open follow-up deadlines', () => {
  const other = { ...client, id: 'b', name: 'Hari', participant: 'IN.ghij', assignee: '', unread: 0, labels: [], client: {}, messages: [{ status: 'failed' }], reminderAt: now - 1 };
  const threads = [client, other];
  for (const q of ['  mayA ', 'bengaluru', 'summer', 'IN.abcdef']) assert.deepEqual(filterThreads(threads, q, 'All', now), [client]);
  for (const key of ['Priority', 'Unread']) assert.deepEqual(filterThreads(threads, '', key, now), [client]);
  for (const key of ['Failed', 'Unassigned', 'Due']) assert.deepEqual(filterThreads(threads, '', key, now), [other]);
  assert.deepEqual(filterThreads([{ ...other, status: 'resolved' }], '', 'Due', now), []);
});

test('a free-form reply closes exactly at expiry, even after ad referrals', () => {
  assert.equal(replyState(client, now).allowed, true);
  assert.equal(replyState({ ...client, source: 'Instagram ad' }, now + 1000).allowed, false);
  assert.equal(replyState(client, now + 1001).allowed, false);
  assert.equal(replyState({ ...client, windowUntil: null }, now).allowed, false);
  assert.match(replyState({ ...client, windowUntil: now + 3600000 }, now).label, /1h/);
});

test('the client never includes staff-only notes in a send request or sends stale draft text', () => {
  const draft = { text: '  Thank you. ', version: 4, note: 'For staff', replyTo: 'in1' };
  assert.deepEqual(messageDraft(draft, client, now, []), { text: 'Thank you.', version: 4, replyTo: 'in1' });
  assert.equal(messageDraft({ ...draft, version: 3 }, client, now, []), null);
  assert.equal(messageDraft(draft, { ...client, identityReview: true }, now, []), null);
  assert.equal(messageDraft(draft, { ...client, status: 'resolved' }, now, []), null);
  assert.equal(messageDraft(draft, client, now + 1000, []), null);
});

test('a template must still be approved and unchanged at dispatch, including when hidden behind a draft', () => {
  const draft = { version: 4, text: 'unrelated', template };
  const late = now + 1001;
  const approved = messageDraft(draft, client, late, [template]);
  assert.equal(approved.text, template.body);
  assert.deepEqual(approved.template, { name: template.name, language: 'en', parameters: [] });
  for (const change of [{ status: 'REJECTED' }, { language: 'hi' }, { body: 'Different price' }]) {
    assert.equal(messageDraft(draft, client, late, [{ ...template, ...change }]), null);
  }
  assert.equal(messageDraft(draft, { ...client, blocked: true }, late, [template]), null);
  const pending = { ...template, body: 'Hello {{1}}' };
  assert.equal(messageDraft({ ...draft, template: pending }, client, late, [pending]), null);
});

import { campaignAudience, previewAttachment } from '../src/utils/metaInbox.js';

test('campaign selector requires marketing consent and excludes paused or blocked clients', () => {
  const approved = { ...client, consent: { marketing: true } };
  const contacts = [approved, client, { ...client, consent: { utility: true } }, { ...approved, handoff: true },
    { ...approved, blocked: true }, { ...approved, snoozeUntil: now + 10 }, { ...approved, identityReview: true }];
  assert.deepEqual(campaignAudience(contacts, now), [approved]);
});

test('preview limits attachments to in-memory simulator assets and sends only a grant and its caption', () => {
  const grant = { grantId: 'demo', simulation: true, caption: 'Test photo', size: 4, mimeType: 'image/png', filename: 'demo.png', expiresAt: now + 1000, type: 'image' };
  const asset = { ...grant, dataUrl: 'data:image/png;base64,AAAA' };
  for (const change of [{ dataUrl: 'https://example.test' }, { simulation: false }, { size: 999999 }, { type: 'svg' }]) {
    assert.throws(() => previewAttachment(grant, { ...asset, ...change }, now));
  }
  const media = previewAttachment(grant, asset, now);
  assert.deepEqual(messageDraft({ version: 4, media }, client, now, []), { version: 4, mediaGrant: 'demo', text: 'Test photo' });
  assert.equal(messageDraft({ version: 4, media }, client, grant.expiresAt, []), null);
  assert.throws(() => previewAttachment(grant, asset, grant.expiresAt));
});

import { readInboxPages } from '../src/utils/metaInbox.js';

test('conversation pagination reconciles overlapping pages and refuses to mix studios or roles', async () => {
  const first = { simulation: true, studio: { id: 'fixture' }, actor: { id: 'member', owner: true }, connection: { connected: true }, threads: [client], nextCursor: 'a' };
  const second = { ...first, nextCursor: null, threads: [client, { ...client, id: 'b' }] };
  const api = page => async (_method, path) => path === '/inbox' ? first : page;
  assert.equal((await readInboxPages(api(second))).threads.length, 1);
  assert.equal((await readInboxPages(api(second), 2)).threads.length, 2);
  for (const change of [{ studio: { id: 'other' } }, { actor: { id: 'member', owner: false } }, { simulation: false }]) {
    await assert.rejects(readInboxPages(api({ ...second, ...change }), 2), /workspace changed/);
  }
});

import { reviewKey, threadAction } from '../src/utils/metaInbox.js';

test('all workflow, reminder and consent actions carry the server version, never a draft-supplied version', () => {
  const data = { studio: { id: 'one' }, actor: { id: 'staff' }, connection: { displayPhone: 'demo' } };
  for (const name of ['quote', 'accept', 'advance', 'edit', 'deliver', 'link', 'revokeLink', 'remind', 'consent']) {
    assert.deepEqual(threadAction(data, client, name, { version: 100, action: 'other' }), { version: 4, action: name });
    assert.equal(threadAction(data, { ...client, version: undefined }, name), null);
  }
  assert.deepEqual(threadAction(data, client, 'note', { text: 'only staff' }), { action: 'note', text: 'only staff' });
});

test('changed client, studio, sender, actor, quote, and conversation version invalidate pending confirmations', () => {
  const data = { studio: { id: 'one' }, actor: { id: 'owner' }, connection: { displayPhone: 'demo' } };
  const reviewed = reviewKey(data, client);
  assert.deepEqual(threadAction(data, client, 'quote', { revision: 2 }, reviewed), { action: 'quote', revision: 2, version: 4 });
  for (const update of [{ studio: { id: 'two' } }, { actor: { id: 'other' } }, { connection: { displayPhone: 'alternate' } }]) {
    assert.equal(threadAction({ ...data, ...update }, client, 'accept', {}, reviewed), null);
  }
  for (const change of [{ version: 5 }, { participant: 'other' }, { client: { ...client.client, quoteRevision: 3 } }, { id: 'changed' }]) {
    assert.equal(threadAction(data, { ...client, ...change }, 'revokeLink', {}, reviewed), null);
  }
});
