'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { configuration, a } = require('./metaWorkflowHarness');
const { offlineMongo } = require('./metaInboxFixture');
const { runInWorkspace } = require('../saas/tenantContext');
const { registryModels, createMetaRegistry } = require('../saas/metaRegistry');
const { scenario, harness, syntheticConfig } = require('./metaRoundTripFixture');
const { settings } = require('./metaRoundTrip');

test('fixed QA pair uses one signed prompt, one image, an approved sample and two receipt IDs', async t => {
  const db = database(), pair = {};
  const h = await harness(t, db, a._id, undefined, pair);
  const result = await h.run(async prompt => {
    await h.post({ messages: [h.inbound(prompt)] }, true);
    await h.post({ messages: [h.inbound(prompt)] });
    await h.post({ messages: [h.inbound(prompt)] });
  }, id => h.post({ statuses: [h.status(id, 'delivered'), h.status(id, 'sent')] }));
  assert.equal(pair.uploads, 1);
  assert.equal(pair.checks, 2);
  assert.deepEqual(h.sent.map(x => x.type), ['image', 'template']);
  assert.equal(result.receipts.length, 2);
  assert.equal(db.stores[a._id].Message.filter(m => m.threadId === result.threadId).length, 3);
  assert.equal(db.stores[a._id].Message.filter(m => m.status === 'delivered').length, 2);
});

test('the two-item grant requires separate consent and cannot be mixed with a text grant', () => {
  const input = syntheticConfig(), env = configuration();
  const { allowOneTestReply, ...rest } = input;
  const { pairFor, drafts } = require('../services/metaTestPair');
  assert.equal(pairFor(settings(env, input, a._id)), undefined);
  assert.throws(() => settings(env, { ...input, allowTestMediaAndTemplate: true }, a._id));
  for (const flag of [false, 'true', 1]) assert.throws(() =>
    settings(env, { ...rest, allowTestMediaAndTemplate: flag }, a._id));
  const run = pairFor(settings(env, { ...rest, allowTestMediaAndTemplate: true }, a._id));
  const binding = { mode: 'test' };
  const attempt = body => run.authorize(binding, { ...body, actorId: 'tester', version: 1, requestId: 'request' });
  assert.throws(() => attempt({ text: 'Other' }));
  assert.throws(() => attempt(drafts()[1]));
  assert.throws(() => attempt({ attachment: { ...drafts()[0].attachment, caption: 'Unapproved' } }));
  attempt(drafts()[0]);
  assert.throws(() => attempt(drafts()[0]));
  assert.throws(() => attempt(drafts()[1]));
  assert.throws(() => run.submit({ type: 'image' }));
});

test('sample preflight, withdrawn approval, STOP during upload and ambiguous delivery fail closed', async t => {
  await assert.rejects(harness(t, database(), a._id, undefined, { status: 'PENDING' }));
  for (const state of ['revoked', 'stop', 'ambiguous', 'wrongReceipt']) {
    const pair = {}, h = await harness(t, database(), a._id, undefined, pair);
    const abort = new AbortController();
    if (state === 'stop') pair.onUpload = () => h.post({ messages: [h.inbound('STOP', h.config.recipient, 'wamid.stopped')] });
    await assert.rejects(h.run(prompt => h.post({ messages: [h.inbound(prompt)] }), async id => {
      if (state === 'ambiguous') throw new Error('Lost response');
      if (state === 'revoked') pair.status = 'PAUSED';
      await h.post({ statuses: [h.status(state === 'wrongReceipt' ? 'wamid.other' : id, 'delivered')] });
      if (state === 'wrongReceipt') setTimeout(() => abort.abort(), 40);
    }, abort.signal));
    assert.equal(pair.uploads, 1);
    assert.equal(h.sent.length, state === 'stop' ? 0 : 1);
  }
});

function database() {
  const env = configuration();
  const db = offlineMongo(env);
  const { Binding, Credential } = registryModels(db.mongoose);
  db.attach({ Binding });
  runInWorkspace(a, () => db.attach({ ...db.models, Credential }));
  return { ...db, env, registry: createMetaRegistry({ env, mongoose: db.mongoose }) };
}

test('test sender round trip checks HMAC, one pinned recipient, a replay, an early receipt and a private inbox', async t => {
  const db = database();
  const { messageId, threadId } = await scenario(t, db, a._id);
  const tenant = db.stores[a._id];
  assert.equal(tenant.Thread.length, 1);
  assert.equal(tenant.Message.filter(m => m.threadId === threadId).length, 2);
  assert.equal(tenant.Message.find(m => m._id === messageId).status, 'delivered');
  assert.equal(tenant.Credential.length, 1);
  assert.doesNotMatch(JSON.stringify(db.stores), /synthetic-temporary-access|12025550199/);
});

test('a different inbound text or STOP prevents an automatic test reply', async t => {
  for (const text of ['STOP', 'unexpected text']) {
    const db = database();
    const h = await harness(t, db, a._id);
    await assert.rejects(h.run(async prompt => {
      await h.post({ messages: [h.inbound(prompt), h.inbound(text, h.config.recipient, 'wamid.new')] });
    }));
    assert.equal(h.sent.length, 0);
    assert.doesNotMatch(JSON.stringify(db.stores), /unexpected text/);
  }
});

test('a signed STOP during the last subscription check cancels the pending test reply', async t => {
  const db = database();
  const h = await harness(t, db, a._id);
  h.onSubscriptionRecheck(() => h.post({ messages: [h.inbound('STOP', h.config.recipient, 'wamid.stop')] }));
  await assert.rejects(h.run(prompt => h.post({ messages: [h.inbound(prompt)] })));
  const tenant = db.stores[a._id];
  assert.equal(tenant.Thread[0].blocked, true);
  assert.equal(tenant.Message.find(m => m.direction === 'out').status, 'failed');
  assert.equal(h.sent.length, 0);
});

test('unrelated text from the tester during final checks cancels the reply without being stored', async t => {
  const db = database();
  const h = await harness(t, db, a._id);
  h.onSubscriptionRecheck(() => h.post({ messages: [h.inbound('cancel this test', h.config.recipient, 'wamid.extra')] }));
  await assert.rejects(h.run(prompt => h.post({ messages: [h.inbound(prompt)] })));
  assert.equal(h.sent.length, 0);
  assert.doesNotMatch(JSON.stringify(db.stores), /cancel this test/);
});

test('an ambiguous reply outcome never triggers a second submission', async t => {
  const h = await harness(t, database(), a._id);
  await assert.rejects(h.run(prompt => h.post({ messages: [h.inbound(prompt)] }),
    async () => { throw new Error('Provider response unavailable'); }));
  assert.equal(h.sent.length, 1);
});

test('an accepted reply needs a status for the exact outbound message to pass', async t => {
  const h = await harness(t, database(), a._id);
  const controller = new AbortController();
  await assert.rejects(h.run(prompt => h.post({ messages: [h.inbound(prompt)] }), async () => {
    await h.post({ statuses: [h.status('wamid.wrong', 'delivered')] });
    setTimeout(() => controller.abort(), 80);
  }, controller.signal), { name: 'AbortError' });
  assert.equal(h.sent.length, 1);
});

test('only an explicit boolean opts the isolated runner into the pinned dashboard checks', () => {
  const input = syntheticConfig();
  const env = configuration();
  assert.equal(settings(env, input, a._id).STUDIO_META_DASHBOARD_PROOF, undefined);
  const pinned = settings(env, { ...input, confirmDashboardTest: true }, a._id);
  assert.equal(pinned.STUDIO_META_DASHBOARD_PROOF, 'confirmed');
  assert.equal(pinned.STUDIO_META_SIGNUP_ENABLED, 'false');
  assert.equal(Object.isFrozen(pinned), true);
  for (const extra of [{ confirmDashboardTest: false }, { confirmDashboardTest: 'true' },
    { confirmDashboardTest: true, endpoint: 'https://invalid.test' }, { STUDIO_META_DASHBOARD_PROOF: 'confirmed' }]) {
    assert.throws(() => settings(env, { ...input, ...extra }, a._id));
  }
});

test('the provider runner rejects DB addresses, inherited flags, alternate URLs and missing consent', () => {
  for (const invalid of [
    { MONGO_URI: 'mongodb://127.0.0.1:27017/example' }, { endpoint: 'https://invalid.test' },
    { STUDIO_META_SIGNUP_ENABLED: 'true' }, { webhookPort: 0 }, { webhookPort: '8080' },
    { allowOneTestReply: false }, { appSecret: '' }, { recipient: '*' }, { token: '' },
  ]) assert.throws(() => settings(configuration(), { ...syntheticConfig(), ...invalid }, a._id));
});
