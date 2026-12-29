'use strict';

// The actual HTTP/replica path and the explicitly offline variant both route
// every provider request to a local fixture. No provider credentials needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { optedIn, isolatedRegistry } = require('../tests/metaReplicaFixture');
const offline = !!globalThis[Symbol.for('sx.connect.fixture')];
const recipient = '12025550100';

// Resolve requests from the current workspace and require its own credential,
// sender, catalog, and media reference. No mutable "current studio" flag.
function provider(h, studios) {
  const { currentWorkspace } = require('../saas/tenantContext');
  const { GRAPH_VERSION } = require('../services/metaConnect');
  const scopes = ['whatsapp_business_management', 'whatsapp_business_messaging'];
  h.changes.assetsResponse = async (url, init) => {
    assert.equal(url.origin, 'https://graph.facebook.com');
    const s = studios.find(item => item.studio._id === currentWorkspace()?._id);
    assert.ok(s);
    const { portfolioId, businessAccountId: account, phoneNumberId: phone, displayPhone } = s.assets;
    const path = url.pathname.slice(('/' + GRAPH_VERSION + '/').length);
    assert.equal(url.pathname, '/' + GRAPH_VERSION + '/' + path);
    if (path === 'oauth/access_token') {
      assert.equal(url.searchParams.get('code'), s.code);
      return Response.json({ access_token: s.token });
    }
    if (path === 'debug_token') {
      assert.equal(url.searchParams.get('input_token'), s.token);
      return Response.json({ data: { is_valid: true, app_id: h.env.STUDIO_META_APP_ID, scopes,
        granular_scopes: scopes.map(scope => ({ scope, target_ids: [account] })) } });
    }
    assert.equal(init.headers.Authorization, 'Bearer ' + s.token);
    switch (path) {
      case account:
        return Response.json({ id: account, owner_business_info: { id: portfolioId }, account_review_status: 'APPROVED' });
      case account + '/phone_numbers':
        return Response.json({ data: [{ id: phone }] });
      case phone:
        return Response.json({ id: phone, display_phone_number: displayPhone, is_on_biz_app: true, platform_type: 'CLOUD_API' });
      case account + '/subscribed_apps':
        assert.equal(init.method, 'POST');
        return Response.json({ success: true });
      case account + '/message_templates':
        assert.equal(init.method, 'GET');
        s.catalogReads++;
        return Response.json({ data: [{ name: 'gallery_ready', language: 'en_US', status: 'APPROVED',
          category: 'UTILITY', components: [{ type: 'BODY', text: s.body }] }] });
      case phone + '/media': {
        assert.equal(init.method, 'POST');
        const file = init.body.get('file');
        assert.equal(file.name, s.file.filename);
        assert.equal(Buffer.from(await file.arrayBuffer()).toString('base64'), s.file.data);
        s.uploads++;
        return Response.json({ id: s.mediaId });
      }
      case phone + '/messages': {
        assert.equal(init.method, 'POST');
        const body = JSON.parse(init.body);
        assert.equal(body.to, recipient);
        if (body.type === 'image') assert.deepEqual(body.image, { id: s.mediaId, caption: s.file.caption });
        else {
          assert.equal(body.type, 'template');
          assert.deepEqual(body.template, { name: 'gallery_ready', language: { code: 'en_US' },
            components: [{ type: 'body', parameters: [{ type: 'text', text: s.label }] }] });
        }
        s.sent.push(body.type);
        // Deliberately collide on provider IDs across independent accounts.
        return Response.json({ messaging_product: 'whatsapp', contacts: [{ input: recipient }],
          messages: [{ id: 'wamid.out.' + body.type }] });
      }
      default: assert.fail('Unexpected provider operation');
    }
  };
}

async function exercise(h) {
  const { a, b, finish, finishPath, message, payload } = require('../tests/metaWorkflowHarness');
  const { simulatedAssets } = require('../services/metaConnect');
  h.env.STUDIO_META_MEDIA_ENABLED = h.env.STUDIO_META_TEMPLATES_ENABLED = 'true';
  // Independent 1x1 grayscale PNGs. Validate the actual bytes as well as
  // each filename, caption and provider media ID at the transport boundary.
  const png = [
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==',
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==',
  ];
  const studios = [a, b].map((studio, actor) => {
    const label = actor ? 'Willow' : 'Cedar';
    return { studio, actor, label, assets: simulatedAssets(studio._id),
      token: 'synthetic-grant-' + label, code: 'synthetic-code-' + label, mediaId: '89000' + actor,
      body: label + ' gallery {{1}} is ready.', catalogReads: 0, uploads: 0, sent: [],
      file: { filename: label + '.png', mime: 'image/png', caption: label + ' proof', data: png[actor] } };
  });
  const both = fn => Promise.all(studios.map(fn));
  const [left, right] = studios;
  h.env.STUDIO_META_TEST_STUDIOS = JSON.stringify(Object.fromEntries(studios.map(({ studio, assets }) => {
    const { portfolioId, businessAccountId, phoneNumberId } = assets;
    return [studio._id, { portfolioId, businessAccountId, phoneNumberId, recipient }];
  })));
  provider(h, studios);

  async function request(s, path, body) {
    const response = await h.call(path, body, s.actor);
    assert.equal(response.status, 200, path + ' for ' + s.label);
    assert.doesNotMatch(JSON.stringify(response.body), /synthetic-(grant|code)-/);
    return response.body;
  }
  await both(async s => {
    const { state } = await h.begin(s.actor);
    const { portfolioId, businessAccountId, phoneNumberId } = s.assets;
    const info = await request(s, finishPath, finish(state, { code: s.code, portfolioId, businessAccountId, phoneNumberId }));
    assert.equal(info.state, 'active');
    assert.equal(info.displayPhone, s.assets.displayPhone);
  });

  function event(s, kind, status) {
    const change = message(s.label + ' enquiry', 'wamid.same.inbound');
    change.value.metadata.phone_number_id = s.assets.phoneNumberId;
    const user = 'IN.ENT.' + s.label;
    if (!kind) change.value.contacts = [{ wa_id: recipient, user_id: user, profile: { name: 'Unused profile' } }];
    if (kind) {
      delete change.value.messages;
      change.value.statuses = [{ id: 'wamid.out.' + kind, status, recipient_id: recipient, recipient_user_id: user,
        timestamp: String(h.changes.now / 1000) }];
    }
    return payload([change], s.assets.businessAccountId).entry[0];
  }
  async function deliver(...entry) {
    assert.equal((await h.post({ object: 'whatsapp_business_account', entry })).status, 200);
  }
  async function inbox(s) {
    const { studio, threads } = await request(s, '/inbox');
    assert.equal(studio.id, s.studio._id);
    assert.equal(threads.length, 1);
    const [thread] = threads;
    assert.equal(thread.phone, recipient);
    assert.doesNotMatch(JSON.stringify(thread), new RegExp(studios[1 - s.actor].label));
    assert.doesNotMatch(JSON.stringify(thread), /consentSource|consentObtainedAt|consentPurpose|booking_form/);
    return thread;
  }

  // Same contact, same ID, same signed batch, then an interleaved replay.
  const unrelated = event(left);
  unrelated.changes[0].value.messages[0].from = '12025550101';
  unrelated.changes[0].value.messages[0].id = 'wamid.wrong.sender';
  await deliver(unrelated, event(left), event(right), event(right), event(left));
  await both(async s => {
    const thread = await inbox(s);
    assert.equal(thread.unread, 1);
    assert.deepEqual(thread.messages.map(m => m.text), [s.label + ' enquiry']);
    s.thread = thread.id;
    const catalog = await request(s, '/templates');
    assert.deepEqual(catalog.templates, [{ name: 'gallery_ready', language: 'en_US', body: s.body, parameters: 1 }]);
  });
  assert.notEqual(left.thread, right.thread);
  await both(async s => {
    const other = studios[1 - s.actor].thread;
    assert.equal((await h.call('/threads/' + other + '/read', {}, s.actor)).status, 404);
    assert.equal((await h.call('/threads/' + other + '/send',
      { version: 1, requestId: 'foreign-thread', attachment: s.file }, s.actor)).status, 404);
    assert.equal((await inbox(s)).unread, 1);
  });

  for (const kind of ['image', 'template']) {
    h.changes.now += 2000;
    await both(async s => {
      const { version } = await inbox(s);
      const content = kind === 'image' ? { attachment: s.file } : { template: {
        name: 'gallery_ready', language: 'en_US', body: s.body, parameters: [s.label], consent: true,
        evidence: { source: 'booking_form', purpose: 'gallery', obtainedAt: h.changes.now - 60000 } } };
      const body = { version, requestId: 'same-request-' + kind, ...content };
      const path = '/threads/' + s.thread + '/send';
      const result = await request(s, path, body);
      assert.equal(result.status, 'accepted');
      assert.equal(result.duplicate, false);
      assert.deepEqual(await request(s, path, body), { ...result, duplicate: true });
    });
    // A receipt for one account must leave the identically numbered message
    // under the other account untouched. Reverse the order on the second send.
    const [first, second] = kind === 'image' ? studios : [right, left];
    const status = async s => (await inbox(s)).messages.at(-1).status;
    const missing = event(first, kind, 'read'), wrong = event(second, kind, 'read');
    delete missing.changes[0].value.statuses[0].recipient_id;
    delete missing.changes[0].value.statuses[0].recipient_user_id;
    wrong.changes[0].value.statuses[0].recipient_id = '12025550101';
    await deliver(missing, wrong);
    assert.deepEqual(await both(status), ['accepted', 'accepted']);
    await deliver(event(first, kind, 'delivered'));
    assert.equal(await status(first), 'delivered');
    assert.equal(await status(second), 'accepted');
    await deliver(event(second, kind, 'delivered'), event(first, kind, 'sent'), event(second, kind, 'delivered'));
    assert.deepEqual(await both(status), ['delivered', 'delivered']);
  }
  await both(async s => {
    assert.equal(s.uploads, 1);
    assert.equal(s.catalogReads, 2);
    assert.deepEqual(s.sent, ['image', 'template']);
    const { messages } = await inbox(s);
    assert.deepEqual(messages.map(m => m.text), [s.label + ' enquiry', '[' + s.file.filename + ']\n' + s.file.caption,
      s.body.replace('{{1}}', s.label)]);
    s.ids = messages.map(m => m.id);
  });
  assert.equal(new Set([...left.ids, ...right.ids]).size, 6);
  return studios;
}

async function verifyDatabases(db, studios) {
  await db.registry.check();
  const { connection } = db.mongoose;
  const { Thread, Message } = require('../models/MetaInbox').metaInboxModels(db.mongoose);
  const global = connection.db;
  const directory = global.collection('saas_meta_bindings');
  assert.equal(await directory.countDocuments(), 2);
  for (const name of [Thread.collection.name, Message.collection.name, 'meta_business_credentials']) {
    assert.equal(await global.collection(name).countDocuments(), 0);
  }
  for (const s of studios) {
    const tenant = connection.getClient().db(s.studio.databaseName);
    const row = await directory.findOne({ _id: s.studio._id });
    assert.equal(row.businessAccountId, s.assets.businessAccountId);
    assert.equal(row.phoneNumberId, s.assets.phoneNumberId);
    const grants = await tenant.collection('meta_business_credentials').find({}).toArray();
    assert.equal(grants.length, 1);
    assert.equal(grants[0]._id, row.generation);
    assert.match(grants[0].sealed, /^v1\.first\./);
    const threads = await tenant.collection(Thread.collection.name).find({}).toArray();
    assert.deepEqual(threads.map(t => t._id), [s.thread]);
    const records = await tenant.collection(Message.collection.name).find({}).toArray();
    const messages = records.filter(m => m.threadId);
    const receipts = records.filter(m => m.canonicalId);
    assert.equal(records.length, 5);
    assert.deepEqual(messages.map(m => m._id).sort(), [...s.ids].sort());
    assert.ok(messages.every(m => m.threadId === s.thread));
    assert.deepEqual(receipts.map(m => m.canonicalId).sort(), s.ids.slice(1).sort());
    assert.equal(messages.filter(m => m.direction === 'out' && m.status === 'delivered').length, 2);
    const template = messages.find(m => m.kind === 'template');
    assert.equal(template.consentSource, 'booking_form');
    assert.equal(template.consentPurpose, 'gallery');
    assert.ok(template.consentObtainedAt <= template.consentAttestedAt);
    const stored = JSON.stringify([row, grants, threads, records]);
    assert.doesNotMatch(stored, /synthetic-(grant|code)-/);
    assert.ok(!studios.some(item => stored.includes(item.file.data)));
    assert.ok(!stored.includes(studios[1 - s.actor].label));
    assert.ok(!stored.includes('Unused profile'));
  }
}

async function disconnectOne(h, db, [left, right]) {
  const { message, payload } = require('../tests/metaWorkflowHarness');
  const lookup = s => h.registry.lookup(s.assets.businessAccountId, s.assets.phoneNumberId);
  const remaining = await lookup(right);
  const path = '/connection/disconnect';
  h.workspaces[left.actor].subscriptionStatus = 'expired';
  const { body } = await h.call('/connection', undefined, left.actor);
  assert.equal(body.canDisconnect, true);
  for (const key of ['canManage', 'canConnect', 'canSend', 'canMedia', 'canTemplates', 'canMarkRead']) {
    assert.equal(body[key], false, key);
  }
  const duringExpiry = message('Expired studio must drop this', 'wamid.after-expiry');
  duringExpiry.value.metadata.phone_number_id = left.assets.phoneNumberId;
  duringExpiry.value.messages[0].from_user_id = 'IN.ENT.' + left.label;
  assert.equal((await h.post(payload([duringExpiry], left.assets.businessAccountId))).status, 200);
  const { threads: whileExpired } = (await h.call('/inbox', undefined, left.actor)).body;
  assert.equal(whileExpired[0].messages.length, 3);
  const revision = body.disconnectRevision;
  assert.match(revision, /^[a-f0-9]{64}$/);
  assert.equal((await h.call(path, { revision }, 2)).status, 402);
  assert.equal((await h.call(path, { revision, studioId: right.studio._id }, left.actor)).status, 400);
  assert.equal((await h.call('/threads/' + left.thread + '/read', {}, left.actor)).status, 402);
  assert.equal((await lookup(left))._id, left.studio._id);
  const result = await h.call(path, { revision }, left.actor);
  assert.equal(result.status, 200);
  assert.equal(result.body.state, 'disconnected');
  assert.equal(await lookup(left), null);
  assert.equal((await lookup(right)).generation, remaining.generation);
  assert.equal((await h.call('/inbox', undefined, left.actor)).status, 409);
  assert.equal((await h.call('/connection', undefined, right.actor)).body.canSend, true);

  // A single signed batch may contain events for both the detached sender
  // and the surviving studio. Only the latter can accept new content.
  h.changes.now += 2000;
  const entry = [left, right].map(s => {
    const change = message(s.label + ' after disconnect', 'wamid.after');
    change.value.metadata.phone_number_id = s.assets.phoneNumberId;
    change.value.messages[0].timestamp = String(h.changes.now / 1000);
    change.value.messages[0].from_user_id = 'IN.ENT.' + s.label;
    return payload([change], s.assets.businessAccountId).entry[0];
  });
  assert.equal((await h.post({ object: 'whatsapp_business_account', entry })).status, 200);
  const { threads } = (await h.call('/inbox', undefined, right.actor)).body;
  assert.equal(threads.length, 1);
  assert.equal(threads[0].id, right.thread);
  assert.equal(threads[0].messages.length, 4);
  assert.equal(threads[0].messages.at(-1).text, right.label + ' after disconnect');
  if (!db) return;
  const { connection } = db.mongoose;
  const { Message } = require('../models/MetaInbox').metaInboxModels(db.mongoose);
  assert.equal(await connection.db.collection('saas_meta_bindings').countDocuments(), 1);
  for (const s of [left, right]) {
    const tenant = connection.getClient().db(s.studio.databaseName);
    const messages = tenant.collection(Message.collection.name);
    assert.equal(await tenant.collection('meta_business_credentials').countDocuments(), s === left ? 0 : 1);
    assert.equal(await messages.countDocuments({ threadId: s.thread }), s === left ? 3 : 4);
    assert.equal(await messages.countDocuments({ _id: { $in: s.ids } }), 3);
  }
}

test('Two studios, one contact: uploads, templates, scoped receipts and independent disconnect', {
  skip: !optedIn && !offline && 'Requires a disposable replica or ./connect-offline', timeout: 90000,
}, async t => {
  const db = optedIn && await isolatedRegistry(t);
  const { createHarness, fixture } = require('../tests/metaWorkflowHarness');
  const h = db ? await createHarness({ ...db, t }) : fixture();
  const studios = await exercise(h);
  if (db) await verifyDatabases(db, studios);
  await disconnectOne(h, db, studios);
});
