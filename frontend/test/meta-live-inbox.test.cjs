'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { configuration, a } = require('../../backend/tests/metaWorkflowHarness');
const { offlineMongo } = require('../../backend/tests/metaInboxFixture');
const { registryModels, createMetaRegistry } = require('../../backend/saas/metaRegistry');
const { runInWorkspace } = require('../../backend/saas/tenantContext');
const { harness } = require('../../backend/tests/metaRoundTripFixture');
const { replyInInbox } = require('../.vite/connect/metaLiveInbox.cjs');

test('private QA worker opens the verified thread, marks read and sends one fixed reply', async t => {
  assert.ok(globalThis[Symbol.for('sx.connect.fixture')]);
  const env = configuration();
  const db = offlineMongo(env);
  const { Binding, Credential } = registryModels(db.mongoose);
  db.attach({ Binding });
  runInWorkspace(a, () => db.attach({ ...db.models, Credential }));
  const h = await harness(t, { ...db, env, registry: createMetaRegistry({ env, mongoose: db.mongoose }) }, a._id, replyInInbox);
  const result = await h.run(prompt => h.post({ messages: [h.inbound(prompt)] }),
    () => h.post({ statuses: [h.status('wamid.out', 'delivered')] }));
  assert.equal(result.status, 'delivered');
  assert.equal(h.sent.length, 1);
  assert.equal(db.stores[a._id].Thread[0].unread, 0);
  assert.equal(globalThis.document, undefined);
});
