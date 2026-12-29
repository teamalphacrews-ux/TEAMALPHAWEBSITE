'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { optedIn, isolatedRegistry } = require('./metaReplicaFixture');

// Only the private replica and disposable HTTP listener use TCP. The harness
// supplies synthetic sessions, workspace records and a fake Graph transport.
test('disposable replica + HTTP: signup, signed webhook, shared reply, opt-out and disconnect', {
  skip: !optedIn && 'Requires explicit opt-in and a disposable local replica executable', timeout: 90000,
}, async t => {
  const replica = await isolatedRegistry(t);
  const { createHarness, a, b } = require('./metaWorkflowHarness');
  const { runScenario } = require('./metaReplicaScenario');
  const h = await createHarness({ ...replica, t });
  const { mongoose, registry } = replica;
  // Query persisted records through the driver's separate DB handles, so
  // a misplaced write cannot pass by being read back through the same proxy.
  await registry.check();
  const db = mongoose.connection.db;
  const tenant = studio => mongoose.connection.getClient().db(studio.databaseName);
  const { Thread, Message, Suppression } = require('../models/MetaInbox').metaInboxModels(mongoose);
  const routes = db.collection('saas_meta_bindings');
  const keys = 'meta_business_credentials';
  const names = [keys, Thread.collection.name, Message.collection.name, Suppression.collection.name];

  assert.equal(await routes.countDocuments(), 0);
  const threadId = await runScenario(h, { async beforeDisconnect(id) {
    await registry.check();
    assert.equal(await routes.countDocuments(), 1);
    const row = await routes.findOne({ _id: a._id });
    assert.equal(row.state, 'active');
    for (const key of ['stateHash', 'sessionHash', 'sealed', 'expiresAt']) assert.equal(row[key], undefined);
    const grant = await tenant(a).collection(keys).findOne({ _id: row.generation });
    assert.ok(grant && /^v1\.next\./.test(grant.sealed));
    assert.doesNotMatch(JSON.stringify({ grant, row }), /synthetic-once|fake-token-never-disclose/);
    assert.equal(await tenant(a).collection(Thread.collection.name).countDocuments({ _id: id, blocked: true }), 1);
    assert.equal(await tenant(a).collection(Message.collection.name).countDocuments({ threadId: id }), 3);
    assert.ok(await tenant(a).collection(Suppression.collection.name).countDocuments() > 0);
    for (const collection of names) {
      assert.equal(await db.collection(collection).countDocuments(), 0);
      assert.equal(await tenant(b).collection(collection).countDocuments(), 0);
    }
  } });
  await registry.check();
  assert.equal(await tenant(a).collection(keys).countDocuments(), 0);
  assert.equal(await routes.countDocuments(), 0);
  assert.equal(await tenant(a).collection(Message.collection.name).countDocuments({ threadId }), 3);
});

test('disposable MongoDB + StudioXOS client: test sender, signed receipt and persisted two-way thread', {
  skip: !optedIn && 'Requires explicit opt-in and a disposable local replica executable', timeout: 90000,
}, async t => {
  const replica = await isolatedRegistry(t);
  const { scenario } = require('./metaRoundTripFixture');
  const { threadId, messageId, studio } = await scenario(t, replica);
  await replica.registry.check();
  const { mongoose } = replica;
  const db = mongoose.connection.getClient().db(studio.databaseName);
  const { Thread, Message } = require('../models/MetaInbox').metaInboxModels(mongoose);
  assert.equal(await db.collection(Thread.collection.name).countDocuments(), 1);
  const messages = db.collection(Message.collection.name);
  assert.equal(await messages.countDocuments({ threadId }), 2);
  assert.equal(await messages.countDocuments({ threadId, direction: 'in', status: 'received' }), 1);
  assert.equal(await messages.countDocuments({ _id: messageId, direction: 'out', status: 'delivered' }), 1);
  assert.equal(await mongoose.connection.db.collection(Message.collection.name).countDocuments(), 0);
  const cred = await db.collection('meta_business_credentials').findOne({});
  assert.match(cred.sealed, /^v1\.qa\./);
  assert.doesNotMatch(JSON.stringify(cred), /synthetic-temporary-access/);
});
