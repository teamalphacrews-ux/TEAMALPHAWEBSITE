'use strict';

const assert = require('node:assert/strict');
const { isAbsolute } = require('node:path');
const { randomBytes } = require('node:crypto');

const hex = bytes => randomBytes(bytes).toString('hex');
const optedIn = process.env.NODE_ENV === 'test' && process.env.STUDIO_META_TEST_REPLICA === 'true' &&
  isAbsolute(process.env.STUDIO_AUDIT_MONGOD || '') && !globalThis[Symbol.for('sx.connect.fixture')];

// startRegistry owns a new loopback process and verifies its PID, temporary
// directory and replica before initialization. Accept no existing database.
async function isolatedRegistry(t) {
  assert.ok(optedIn, 'A local test executable and disposable replica opt-in are required.');
  assert.ok(!Object.keys(process.env).some(name =>
    /^(MONGO|DATABASE_|DB_|ATLAS_|STUDIO_(META_(?!TEST_REPLICA$)|MONGO|CONNECT_)|SAAS_|META_|WHATSAPP_|WABB_|TELNYX_|JWT_|FB_|FACEBOOK_)/i.test(name)),
  'Run this disposable test without inherited database or integration settings.');
  const mongoose = require('mongoose');
  assert.equal(mongoose.connection.readyState, 0);
  require('../saas/tenantModels').installTenantModels(mongoose);
  await require('./platformRegistry').startRegistry(t);
  const { name, port, host, db } = mongoose.connection;
  assert.equal(host, '127.0.0.1');
  assert.match(name, /^test_platform_[a-f0-9]{16}$/);
  assert.equal(db.databaseName, name);
  const replica = name.slice('test_'.length);
  const hello = await db.admin().command({ hello: 1 });
  assert.equal(hello.setName, replica);
  assert.equal(hello.isWritablePrimary, true);
  assert.deepEqual(hello.hosts, [host + ':' + port]);
  const marker = hex(16);
  const env = {
    NODE_ENV: 'development', SAAS_ENABLED: 'true', STUDIO_META_ENABLED: 'true', STUDIO_META_SANDBOX_ID: marker,
    MONGO_URI: 'mongodb://' + host + ':' + port + '/' + name + '?replicaSet=' + replica,
  };
  const registry = require('../saas/metaRegistry').createMetaRegistry({ env, mongoose });
  await assert.rejects(registry.ready(), { code: 'META_SANDBOX' });
  await db.collection('studio_meta_sandbox').insertOne({ _id: marker, disposable: true, replica });
  await registry.ready();
  const indexes = await db.collection('saas_meta_bindings').indexes();
  for (const field of ['phoneNumberId', 'businessAccountId']) {
    assert.ok(indexes.some(index => index.key[field] === 1 && index.unique && index.partialFilterExpression));
  }
  assert.ok(indexes.some(index => index.key.expiresAt === 1 && index.expireAfterSeconds === 0));
  return { env, mongoose, registry };
}

module.exports = { optedIn, isolatedRegistry };
