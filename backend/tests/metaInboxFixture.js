'use strict';

const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const Mongoose = require('mongoose');
const sift = require('sift').default;
const { installTenantModels } = require('../saas/tenantModels');
const { metaInboxModels } = require('../models/MetaInbox');
const { sandbox } = require('../saas/metaRegistry');

// Real Mongoose schemas, validators, query casting and tenant routing. Replace
// only the storage boundary. No sockets or default Mongoose connection.
function offlineMongo(env) {
  const mongoose = new Mongoose.Mongoose({ autoIndex: false, autoCreate: false, bufferCommands: false });
  installTenantModels(mongoose);
  const platform = mongoose.connection;
  const expected = env && sandbox(env);
  if (env?.STUDIO_META_ROLLOUT === 'subscribers') {
    assert.equal(env.MONGO_URI, 'mongodb+srv://db.invalid/fixture_platform');
    Object.defineProperty(platform, 'readyState', { value: 1, writable: true });
    platform.name = 'fixture_platform';
    const client = { options: { tls: true } };
    platform.getClient = () => client;
    platform.db = {
      databaseName: platform.name,
      admin: () => ({ command: async () => ({
        setName: 'mock_replica', isWritablePrimary: true, logicalSessionTimeoutMinutes: 30,
      }) }),
    };
  }
  if (expected) {
    // Model only the sandbox handshake used by verifySandbox.
    Object.defineProperty(platform, 'readyState', { value: 1, writable: true });
    Object.assign(platform, { name: expected.name, host: '127.0.0.1', port: expected.port });
    platform.db = {
      databaseName: expected.name,
      admin: () => ({ command: async () => ({
        setName: expected.setName, isWritablePrimary: true, hosts: [platform.host + ':' + expected.port],
      }) }),
      collection: name => name === 'studio_meta_sandbox' ? {
        findOne: async filter => [{ _id: expected.marker, replica: expected.setName, disposable: true }].find(sift(filter)),
      } : {},
    };
  }
  const models = { ...metaInboxModels(mongoose), OptOut: mongoose.model('WhatsAppOptOut', new mongoose.Schema({ _id: String })) };
  const indexes = [], created = [], stores = {};
  let queue = Promise.resolve();
  function transaction(callback) {
    const run = queue.then(async () => {
      const snapshot = structuredClone(stores);
      let active = true;
      try { return await callback({ fixture: true, client: platform.getClient(), inTransaction: () => active }); }
      catch (error) {
        for (const [id, collections] of Object.entries(snapshot)) Object.assign(stores[id], collections);
        throw error;
      } finally { active = false; }
    });
    queue = run.catch(() => {});
    return run;
  }

  function attach(entries) {
    for (const [name, model] of Object.entries(entries)) {
      // Resolve each proxy inside its intended runInWorkspace context.
      const actual = model.find().model, db = actual.db, collection = actual.collection;
      const data = stores[db === platform ? 'platform' : db.name.slice(7)] ||= {};
      if (data[name]) continue;
      db.createCollection = async label => created.push([db.name, label]);
      db.transaction = transaction;
      data[name] = [];
      const unique = [['_id']];
      collection.createIndex = async (keys, options) => {
        indexes.push([db.name, keys]);
        if (options.unique) unique.push(Object.keys(keys));
      };
      function write(row, previous) {
        assert.notEqual(name, 'OptOut', 'legacy records must remain read only');
        for (const fields of unique) {
          if (fields.some(field => row[field] == null)) continue; // partial unique sender indexes
          if (data[name].some(other => previous !== other && fields.every(field => row[field] === other[field]))) {
            throw Object.assign(new Error('Duplicate key'), { code: 11000 });
          }
        }
        if (previous) data[name][data[name].indexOf(previous)] = structuredClone(row);
        else data[name].push(structuredClone(row));
      }
      function project(row, projection) {
        if (!row) return null;
        const result = structuredClone(row);
        for (const [field, visible] of Object.entries(projection || {})) if (!visible) delete result[field];
        return result;
      }
      collection.findOne = async (filter, options) => project(data[name].find(sift(filter)), options.projection);
      collection.find = (filter, options) => ({
        toArray: async () => data[name].filter(sift(filter)).sort((a, b) => {
          for (const [field, order] of Object.entries(options.sort || {})) {
            if (a[field] !== b[field]) return a[field] > b[field] ? order : -order;
          }
          return 0;
        }).slice(0, options.limit || Infinity).map(row => project(row, options.projection)),
      });
      collection.insertOne = async row => {
        write(row);
        return { acknowledged: true, insertedId: row._id };
      };
      collection.deleteOne = async filter => {
        const index = data[name].findIndex(sift(filter));
        if (index >= 0) data[name].splice(index, 1);
        return { acknowledged: true, deletedCount: Number(index >= 0) };
      };
      collection.replaceOne = async (filter, row, options) => {
        assert.ok(options.session.fixture);
        const previous = data[name].find(sift(filter));
        if (previous || options.upsert) write(row, previous);
        return { acknowledged: true, matchedCount: Number(!!previous) };
      };
      for (const operation of ['updateOne', 'updateMany', 'findOneAndUpdate']) {
        collection[operation] = async (filter, update, options) => {
          const rows = data[name].filter(sift(filter));
          const matchedCount = rows.length;
          if (!rows.length && options.upsert) rows.push(null);
          let row, modifiedCount = 0;
          if (name === 'Binding' && update.$inc?.intakeRevision) assert.equal(options.session.inTransaction(), true);
          for (const previous of rows) {
            const seed = Object.fromEntries(Object.entries(filter).filter(([, v]) => typeof v !== 'object'));
            row = { ...(previous || { ...seed, ...update.$setOnInsert }), ...update.$set };
            for (const field of Object.keys(update.$unset || {})) delete row[field];
            for (const [field, n] of Object.entries(update.$inc || {})) row[field] = (row[field] ?? 0) + n;
            for (const [field, n] of Object.entries(update.$max || {})) row[field] = Math.max(n, row[field]);
            if (previous && !isDeepStrictEqual(row, previous)) modifiedCount++;
            write(row, previous);
            if (operation !== 'updateMany') break;
          }
          return operation === 'findOneAndUpdate' ? project(row, options.projection) :
            { acknowledged: true, matchedCount, modifiedCount };
        };
      }
    }
  }
  return { mongoose, models, stores, indexes, created, attach };
}

module.exports = { offlineMongo };
