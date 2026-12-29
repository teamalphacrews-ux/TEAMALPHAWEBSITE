'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { offlineMongo } = require('./metaInboxFixture');
const { runInWorkspace } = require('../saas/tenantContext');
const { createMetaInbox } = require('../services/metaInbox');
const { DAY } = require('../services/metaInboxEvents');

const A = { _id: 'a'.repeat(24), databaseName: 'studio_' + 'a'.repeat(24) };
const B = { _id: 'b'.repeat(24), databaseName: 'studio_' + 'b'.repeat(24) };
const now = 1800000000000;
const phone = '12025550101';
const binding = { studioId: A._id, phoneNumberId: '71000000', businessAccountId: '72000000',
  portfolioId: '73000000', generation: '1'.repeat(32), connectedAt: now - 60000, mode: 'coexistence', history: true };
const change = (value, field = 'messages') => ({ field, value: {
  messaging_product: 'whatsapp', metadata: { phone_number_id: binding.phoneNumberId }, ...value,
} });
const live = (id, body = 'Hello', extra) => ({ id, timestamp: String(now / 1000),
  from: phone, text: { body }, type: 'text', ...extra });
const input = (thread, extra) => ({ actorId: 'owner', version: thread.version, requestId: 'request_1234', text: 'Hi!', ...extra });

function fixture() {
  const { models, attach, stores, indexes, created } = offlineMongo();
  for (const workspace of [A, B]) runInWorkspace(workspace, () => attach(models));
  let at = now;
  const service = createMetaInbox({ models, clock: () => at });
  return { service, models, stores, created, indexes, tick: ms => { at += ms; },
    first: async (b = binding) => (await service.list(b)).threads[0],
    accept: (...messages) => service.receive(binding, change({ messages })) };
}

test('inbox routes models by verified workspace, creates isolated indexes and rejects foreign or stale scopes', async () => {
  const { service, created, indexes, accept, first } = fixture();
  await assert.rejects(service.ready(), { code: 'META_INBOX_SCOPE' });
  await assert.rejects(service.list(binding), { code: 'META_INBOX_SCOPE' });
  await runInWorkspace(A, async () => {
    await service.ready();
    assert.equal(created.length, 3);
    assert.ok(indexes.length >= 4 && indexes.every(([name]) => name === A.databaseName));
    await accept(live('m1'), live('m1'), live('old', 'previous connection', { timestamp: String(now / 1000 - 61) }));
    await service.receive(binding, change({ metadata: { phone_number_id: '12345' }, messages: [live('m2')] }));
    const thread = await first();
    assert.equal(thread.unread, 1);
    assert.equal(thread.messages.length, 1);
    assert.equal(thread.windowUntil, now + DAY);
    assert.equal(thread.messages[0].text, 'Hello');
    const fresh = { ...binding, generation: '2'.repeat(32) };
    assert.equal(await first(fresh), undefined);
    await assert.rejects(service.markRead(fresh, thread.id), { status: 404 });
    await assert.rejects(service.list(binding, { cursor: { $ne: null } }), { status: 400 });
    await service.markRead(binding, thread.id);
    assert.equal((await first()).unread, 0);
    await runInWorkspace(B, async () => {
      await assert.rejects(first(), { status: 403 });
      assert.equal(await first({ ...binding, studioId: B._id }), undefined);
    });
  });
});

test('contact removals win ties, history and echoes never open a window or increment unread', () => runInWorkspace(A, async () => {
  const { service, first } = fixture();
  const contact = (action, timestamp = now / 1000) => change({ state_sync: [{ type: 'contact', action,
    contact: { phone_number: phone, full_name: 'Sample client' }, metadata: { timestamp } }] }, 'smb_app_state_sync');
  const history = change({ history: [{ threads: [{ id: phone, messages: [
    live('past', 'Old message', { timestamp: String(now / 1000 - 3600) }),
    live('expired', 'Too old', { timestamp: String(now / 1000 - 181 * DAY / 1000) }),
  ] }] }] }, 'history');
  await service.receive({ ...binding, history: false }, history);
  await service.receive(binding, contact('add'));
  assert.equal(await first(), undefined);
  await service.receive(binding, history);
  await service.receive(binding, history);
  assert.equal((await first()).name, 'Sample client');
  await service.receive(binding, contact('remove'));
  await service.receive(binding, contact('add'));
  await service.receive(binding, change({ message_echoes: [live('mobile', 'Mobile reply', { to: phone })] }, 'smb_message_echoes'));
  const thread = await first();
  assert.equal(thread.name, 'WhatsApp client');
  assert.equal(thread.windowUntil, 0);
  assert.equal(thread.unread, 0);
  assert.ok(thread.handoff);
  assert.deepEqual(thread.messages.map(m => [m.direction, m.text]), [['in', 'Old message'], ['out', 'Mobile reply']]);
  await assert.rejects(service.send(binding, thread.id, input(thread), assert.fail), { code: 'META_INBOX_POLICY' });
}));

test('STOP follows user and phone identities across reconnects without mutating existing opt-outs', () => runInWorkspace(A, async () => {
  const { service, first, accept, stores } = fixture();
  await accept(live('1'), live('2', 'No more', { from_user_id: 'IN.client', type: 'button', button: { payload: 'OPT_OUT' } }));
  const { threads } = await service.list(binding);
  assert.equal(threads.length, 2);
  assert.ok(threads.every(t => t.identityReview && t.blocked));
  assert.equal(stores[A._id].Suppression.length, 2);
  assert.doesNotMatch(JSON.stringify(stores[A._id].Suppression), /12025550101|client/);
  const fresh = { ...binding, generation: '2'.repeat(32) };
  await service.receive(fresh, change({ messages: [live('3')] }));
  const blocked = await first(fresh);
  assert.ok(blocked.blocked);
  await assert.rejects(service.send(fresh, blocked.id, input(blocked), assert.fail), { code: 'META_INBOX_POLICY' });
}));

test('opt-in references must identify live inbound text from the same chat and connection', () => runInWorkspace(A, async () => {
  const { service, stores, accept, tick } = fixture();
  await accept(live('permission', 'Yes, send my gallery in WhatsApp.'),
    live('other', 'Please update me.', { from: '12025550102' }));
  await service.receive(binding, change({ message_echoes: [live('mine', 'My own reply', { to: phone })] },
    'smb_message_echoes'));
  await service.receive(binding, change({ history: [{ threads: [{ id: phone, messages: [
    live('old', 'Older permission', { timestamp: String(now / 1000 - 120) }),
  ] }] }] }, 'history'));
  const { threads } = await service.list(binding);
  const thread = threads.find(t => t.phone === phone);
  const other = threads.find(t => t.phone !== phone);
  const original = thread.messages.find(m => m.origin === 'live');
  const template = { name: 'gallery_ready', language: 'en_US', body: 'Gallery ready.', parameters: [], consent: true };
  const evidence = { source: 'whatsapp', purpose: 'gallery', messageId: original.id, obtainedAt: original.at };
  const send = (entry, dispatch = assert.fail, reference = binding, target = thread) =>
    service.send(reference, target.id, { version: target.version, requestId: 'gallery_send_1',
      actorId: 'staff', template: { ...template, evidence: entry } }, dispatch);
  for (const item of [...thread.messages.filter(m => m.id !== original.id), other.messages[0]]) {
    await assert.rejects(send({ ...evidence, messageId: item.id, obtainedAt: item.at }), { code: 'META_INBOX_INPUT' });
  }
  for (const mismatch of [{ messageId: '0'.repeat(64) }, { messageId: 'permission' }, { obtainedAt: original.at - 1 }])
    await assert.rejects(send({ ...evidence, ...mismatch }), { code: 'META_INBOX_INPUT' });
  const fresh = { ...binding, generation: '5'.repeat(32) };
  await service.receive(fresh, change({ messages: [live('permission')] }));
  const next = (await service.list(fresh)).threads[0];
  await assert.rejects(send(evidence, assert.fail, fresh, next), { code: 'META_INBOX_INPUT' });
  tick(DAY + 1000);
  const result = await send(evidence, async body => {
    const { name, language, body: text, parameters } = template;
    assert.deepEqual(body, { to: phone, type: 'template', template: { name, language, body: text, parameters } });
    return { id: 'wamid.gallery' };
  });
  assert.equal(result.status, 'accepted');
  const record = stores[A._id].Message.find(m => m._id === result.id);
  assert.equal(record.consentMessageId, original.id);
  assert.equal(record.consentObtainedAt, original.at);
  assert.equal(record.consentSource, 'whatsapp');
  assert.equal(record.consentPurpose, 'gallery');
  assert.doesNotMatch(JSON.stringify(record), /send my gallery/);
  assert.doesNotMatch(JSON.stringify(await service.list(binding)), /consentMessageId|consentSource|consentObtainedAt/);
}));

test('rechecks legacy opt-out and reply expiry during claim, before any transport call', () => runInWorkspace(A, async () => {
  const { service, first, accept, tick, stores } = fixture();
  await accept(live('1'));
  const thread = await first();
  stores[A._id].OptOut.push({ _id: createHash('sha256').update(A._id + ':' + phone).digest('hex') });
  const send = () => service.send(binding, thread.id, input(thread), assert.fail);
  await assert.rejects(send(), { code: 'META_INBOX_POLICY' });
  stores[A._id].OptOut.length = 0;
  tick(DAY);
  await assert.rejects(send(), { code: 'META_INBOX_POLICY' });
}));

test('a STOP during authorization invalidates the claim before Graph dispatch', () => runInWorkspace(A, async () => {
  const { service, first, accept } = fixture();
  await accept(live('first'));
  const thread = await first();
  let sent = false;
  const result = await service.send(binding, thread.id, input(thread), async (args, recheck) => {
    assert.equal(args.to, phone);
    await accept(live('second', 'stop'));
    await recheck();
    sent = true;
    return { id: 'unexpected' };
  });
  assert.equal(result.status, 'failed');
  assert.equal(sent, false);
  assert.equal((await first()).blocked, true);
}));

test('a bounded inbox cursor breaks timestamp ties and reactions cannot open reply windows', () => runInWorkspace(A, async () => {
  const { service, accept } = fixture();
  await accept(...Array.from({ length: 22 }, (_, i) => live('reply.' + i, 'reaction', {
    from: String(12025550100 + i), type: 'reaction',
  })));
  const page = await service.list(binding);
  assert.equal(page.threads.length, 20);
  const rest = await service.list(binding, { cursor: page.nextCursor });
  assert.equal(rest.nextCursor, null);
  const rows = [...page.threads, ...rest.threads];
  assert.equal(new Set(rows.map(t => t.id)).size, 22);
  assert.ok(rows.every(t => t.windowUntil === 0));
}));

test('claims once, resolves early receipts, coalesces echoes and rejects stale or changed requests', () => runInWorkspace(A, async () => {
  const { service, first, accept } = fixture();
  await accept(live('in'));
  const thread = await first();
  const receipt = (status, recipient = phone) => service.receive(binding,
    change({ statuses: [{ id: 'out', recipient_id: recipient, status, timestamp: now / 1000 }] }));
  let calls = 0;
  const send = (extra = {}) => service.send(binding, thread.id, input(thread, extra), async args => {
    calls++;
    assert.deepEqual(args, { type: 'text', to: phone, text: 'Hi!' });
    await receipt('delivered');
    return { id: 'out' };
  });
  const [result, duplicate] = await Promise.all([send(), send()]);
  assert.equal(calls, 1);
  assert.equal(duplicate.duplicate, true);
  assert.equal(result.status, 'delivered');
  await service.receive(binding, change({ message_echoes: [live('out', 'Hi!', { to: phone })] }, 'smb_message_echoes'));
  await receipt('failed');
  await receipt('read', '12025550102');
  assert.equal((await send()).status, 'delivered');
  await receipt('read');
  await receipt('sent');
  assert.equal((await send()).status, 'read');
  assert.equal((await first()).messages.length, 2);
  await assert.rejects(send({ actorId: 'other' }), { status: 409 });
  await assert.rejects(send({ text: 'different' }), { status: 409 });
  await assert.rejects(send({ requestId: 'new_request_10' }), { status: 409 });
  assert.equal(calls, 1);
  assert.doesNotMatch(JSON.stringify(await first()), /fingerprint|actorId|request_1234|canonicalId/);
}));

const receipt = extra => ({ id: 'wamid.out', status: 'delivered', timestamp: String(now / 1000),
  recipient_id: phone, ...extra });

test('unbound, malformed and stale receipts never create pending evidence or advance a known send', () => runInWorkspace(A, async () => {
  const { service, first, accept, stores } = fixture();
  const invalid = [
    { recipient_id: undefined }, { recipient_id: null, recipient_user_id: null },
    { recipient_user_id: 'invalid' }, { recipient_id: {}, recipient_user_id: 'IN.client' },
    { timestamp: undefined }, { timestamp: 'not-a-time' }, { timestamp: now / 1000 - 61 },
    { timestamp: now / 1000 + 61 }, { status: 'invalid' }, { id: '' },
  ].map(receipt);
  const receive = statuses => service.receive(binding, change({ statuses }));
  await receive(invalid);
  assert.deepEqual(stores[A._id].Message, []);
  await accept(live('in', 'Inquiry', { from_user_id: 'IN.client' }));
  const thread = await first();
  const sent = await service.send(binding, thread.id, input(thread), async () => ({ id: 'wamid.out' }));
  await receive([...invalid, receipt({ timestamp: now / 1000 - 1 }), receipt({ id: 'in' }),
    receipt({ recipient_user_id: 'IN.other' }), receipt({ recipient_id: '12025550102', recipient_user_id: 'IN.client' })]);
  await service.receive({ ...binding, generation: '2'.repeat(32) }, change({ statuses: [receipt()] }));
  const messages = (await first()).messages;
  assert.equal(messages.find(m => m.id === sent.id).status, 'accepted');
  assert.equal(messages.find(m => m.direction === 'in').status, 'received');
  await receive([receipt({ recipient_user_id: 'IN.client' })]);
  assert.equal((await first()).messages.find(m => m.id === sent.id).status, 'delivered');
}));

test('early receipts correlate per identity, deduplicate and cannot mask a valid lower status', () => runInWorkspace(A, async () => {
  for (const wrongFirst of [true, false]) {
    const { service, first, accept, stores, tick } = fixture();
    await accept(live('in', 'Hi', { from_user_id: 'IN.client' }));
    const thread = await first();
    const receive = statuses => service.receive(binding, change({ statuses }));
    const bad = [
      receipt({ status: 'read', recipient_id: '12025550102' }),
      receipt({ status: 'read', recipient_user_id: 'IN.other' }),
      receipt({ status: 'read', timestamp: now / 1000 - 1 }),
    ];
    const good = [receipt(), receipt(), receipt({ status: 'sent' })];
    tick(999);
    let calls = 0;
    const send = () => service.send(binding, thread.id, input(thread), async () => {
      calls++;
      await receive(wrongFirst ? [...bad, ...good] : [...good, ...bad]);
      const pending = stores[A._id].Message.filter(m => m.pendingReceipts);
      assert.equal(pending.length, 1);
      assert.equal(pending[0].pendingReceipts.length, 5);
      assert.doesNotMatch(JSON.stringify(pending), /1202555010|IN\.other|wamid\.out/);
      return { id: 'wamid.out' };
    });
    assert.equal((await send()).status, 'delivered');
    assert.ok(stores[A._id].Message.every(m => !m.pendingReceipts && !m.expiresAt));
    tick(3 * DAY);
    await receive([receipt({ status: 'failed' }), receipt({ status: 'sent' })]);
    assert.equal((await send()).status, 'delivered');
    await receive([receipt({ status: 'read', recipient_id: undefined, recipient_user_id: 'IN.client' }), receipt()]);
    assert.equal((await send()).status, 'read');
    assert.equal(calls, 1);
  }
}));

test('a duplicate key on competing early receipts retries only the database transaction', () => runInWorkspace(A, async () => {
  const { service, first, accept, models } = fixture();
  await accept(live('in'));
  const thread = await first();
  // The offline double serializes transactions. Inject the first-insert
  // conflict so the delivered callback has to reconcile with the sent row.
  const collection = models.Message.find().model.collection;
  const replace = collection.replaceOne;
  let attempts = 0, calls = 0;
  collection.replaceOne = async (filter, row, options) => {
    if (row.pendingReceipts?.some(r => r.status === 'delivered') && ++attempts === 1) {
      throw Object.assign(new Error('Concurrent provider ID'), { code: 11000 });
    }
    return replace(filter, row, options);
  };
  const post = status => service.receive(binding, change({ statuses: [receipt({ status })] }));
  const send = () => service.send(binding, thread.id, input(thread), async () => {
    calls++;
    await Promise.all([post('delivered'), post('sent')]);
    return { id: 'wamid.out' };
  });
  assert.equal((await send()).status, 'delivered');
  assert.equal((await send()).duplicate, true);
  assert.equal(attempts, 2);
  assert.equal(calls, 1);
  assert.equal((await first()).messages.length, 2);
}));

test('BSUID-only replies require the same user, including receipts arriving before Graph returns', () => runInWorkspace(A, async () => {
  const { service, first, accept } = fixture();
  const userId = 'IN.ENT.abc123';
  await accept(live('in', 'Hi', { from: undefined, from_user_id: userId }));
  const thread = await first();
  assert.equal(thread.phone, '');
  const receive = statuses => service.receive(binding, change({ statuses }));
  const value = await service.send(binding, thread.id, input(thread), async ({ to }) => {
    assert.equal(to, userId);
    await receive([receipt({ status: 'read' }), receipt({ recipient_id: undefined, recipient_user_id: userId })]);
    return { id: 'wamid.out' };
  });
  assert.equal(value.status, 'delivered');
  await receive([receipt({ status: 'read', recipient_user_id: userId })]);
  const result = await first();
  assert.equal(result.phone, '');
  assert.equal(result.messages.find(m => m.id === value.id).status, 'read');
}));

test('early echo evidence is bounded, expires before TTL cleanup and cannot recreate a conversation', () => runInWorkspace(A, async () => {
  const { service, first, stores, tick } = fixture();
  const pending = () => stores[A._id].Message[0];
  const receive = statuses => service.receive(binding, change({ statuses }));
  await receive([receipt({ status: 'read' })]);
  const expiry = +pending().expiresAt;
  tick(DAY);
  await receive([receipt({ status: 'read' }), ...Array.from({ length: 30 }, (_, n) =>
    receipt({ recipient_id: String(12025550200 + n) }))]);
  assert.equal(+pending().expiresAt, expiry);
  assert.equal(stores[A._id].Message.length, 1);
  assert.equal(pending().pendingReceipts.length, 16);
  assert.equal(await first(), undefined);
  tick(6 * DAY);
  await receive([receipt({ status: 'read' }), receipt({ id: 'other' })]);
  assert.equal(+pending().expiresAt, expiry);
  assert.equal(stores[A._id].Message.length, 1);
  const echo = live('wamid.out', 'Hi', { to: phone });
  await service.receive(binding, change({ message_echoes: [echo] }, 'smb_message_echoes'));
  assert.equal((await first()).messages[0].status, 'sent');
  await receive([receipt()]);
  assert.equal((await first()).messages[0].status, 'delivered');
  assert.ok(!pending().pendingReceipts && !pending().expiresAt);
}));

test('a matching early echo coalesces but a stale provider ID cannot overwrite the echo or transfer its receipt', () => runInWorkspace(A, async () => {
  for (const stale of [true, false]) {
    const { service, first, accept, tick } = fixture();
    await accept(live('in'));
    const thread = await first();
    tick(stale ? 1000 : 999);
    let calls = 0;
    const send = () => service.send(binding, thread.id, input(thread), async () => {
      calls++;
      await service.receive(binding, change({ statuses: [receipt()] }));
      const echo = live('wamid.out', stale ? 'Earlier reply' : 'Hi!', { to: phone });
      await service.receive(binding, change({ message_echoes: [echo] }, 'smb_message_echoes'));
      return { id: 'wamid.out' };
    });
    const result = await send();
    assert.equal(result.status, stale ? 'unknown' : 'delivered');
    assert.equal((await send()).status, result.status);
    assert.equal(calls, 1);
    const replies = (await first()).messages.filter(m => m.direction === 'out');
    assert.equal(replies.length, stale ? 2 : 1);
    assert.equal(replies.find(m => m.status === 'delivered').text, stale ? 'Earlier reply' : 'Hi!');
  }
}));

test('uncertain claims never auto-retry, expired pending sends display unknown, definite errors stay failed', () => runInWorkspace(A, async () => {
  const { service, first, accept, tick } = fixture();
  await accept(live('in'));
  const thread = await first();
  let calls = 0;
  const send = () => service.send(binding, thread.id, input(thread), async () => {
    calls++;
    tick(120001);
    assert.ok((await first()).messages.some(m => m.status === 'unknown'));
    throw new Error('private provider detail');
  });
  assert.equal((await send()).status, 'unknown');
  assert.equal((await send()).status, 'unknown');
  assert.equal(calls, 1);
  const failed = await service.send(binding, thread.id, input(await first(), { requestId: 'second_request' }), async () => {
    throw Object.assign(new Error('private provider detail'), { ambiguous: false });
  });
  assert.equal(failed.status, 'failed');
  assert.doesNotMatch(JSON.stringify(await first()), /private provider/);
}));
