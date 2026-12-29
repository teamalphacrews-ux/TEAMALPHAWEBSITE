'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { configuration, a } = require('./metaWorkflowHarness');
const { offlineMongo } = require('./metaInboxFixture');
const { runInWorkspace } = require('../saas/tenantContext');
const { registryModels, createMetaRegistry } = require('../saas/metaRegistry');
const { scenario, harness, syntheticConfig } = require('./metaRoundTripFixture');
const { settings } = require('./metaRoundTrip');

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

test('the provider runner rejects DB addresses, inherited flags, alternate URLs and missing consent', () => {
  for (const invalid of [
    { MONGO_URI: 'mongodb://127.0.0.1:27017/example' }, { endpoint: 'https://invalid.test' },
    { STUDIO_META_SIGNUP_ENABLED: 'true' }, { webhookPort: 0 }, { webhookPort: '8080' },
    { allowOneTestReply: false }, { appSecret: '' }, { recipient: '*' }, { token: '' },
  ]) assert.throws(() => settings(configuration(), { ...syntheticConfig(), ...invalid }, a._id));
});
