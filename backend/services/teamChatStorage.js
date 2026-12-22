const { Channel, Post, Read } = require('../models/TeamChat');

// Model.init() can retain an initial connection or index failure for the
// lifetime of a process. Scope recovery to the selected tenant connection,
// coalesce concurrent requests and never drop or replace existing indexes.
const storage = new WeakMap();
const inspected = new WeakSet();
const errorTypes = new Set(['MongoServerError', 'MongoNetworkError', 'MongoServerSelectionError',
  'MongoNetworkTimeoutError', 'MongooseError', 'CastError', 'TypeError', 'ValidationError', 'RangeError']);

// MongoDB 8000 covers multiple provider restrictions. Only report a
// capacity problem when the error explicitly identifies one.
function storageReason(error) {
  if (error?.code !== 8000) return 'other';
  const message = String(error.errmsg || error.message || '');
  if (/collection(?:s)? (?:limit|quota)|\d+ collections? (?:of|out of|allowed)|maximum (?:number of |\d+ )?collections|cannot create a new collection/i.test(message)) return 'collection-limit';
  if (/space quota|storage (?:limit|quota)|over (?:your )?space limit/i.test(message)) return 'storage-limit';
  return 'provider';
}

function capacityError(error) {
  return ['collection-limit', 'storage-limit'].includes(storageReason(error));
}

// Never include error text, values, request URLs, identifiers or credentials.
function report(stage, error) {
  const kind = errorTypes.has(error?.name) ? error.name : 'Error';
  const code = Number.isSafeInteger(error?.code) ? error.code : 0;
  console.error('Team chat failure', stage, kind, code, storageReason(error));
}

// Mongoose starts initialization when the connection registers its models.
// Observe the result once without delaying reads or accepting client data.
function observeChatStorage() {
  const db = Channel.db;
  if (inspected.has(db)) return;
  inspected.add(db);
  for (const model of [Channel, Post, Read]) {
    model.init().catch(error => report('init-' + model.modelName, error));
  }
}

function matches(index, [key, options]) {
  return JSON.stringify(index.key) === JSON.stringify(key)
    && Boolean(index.unique) === Boolean(options.unique)
    && Boolean(index.sparse) === Boolean(options.sparse)
    && !index.partialFilterExpression && index.expireAfterSeconds === undefined
    && (!index.collation || index.collation.locale === 'simple');
}

async function recover(model, error) {
  const required = [[{ _id: 1 }, {}], ...model.schema.indexes()];
  const list = () => model.collection.listIndexes().toArray();
  let indexes;
  try {
    indexes = await list();
  } catch (failure) {
    if (failure.code !== 26) throw failure; // NamespaceNotFound
    await model.createCollection();
    indexes = await list();
  }
  if (required.every(entry => indexes.some(index => matches(index, entry)))) return;
  // No destructive sync. A conflicting or missing uniqueness constraint
  // must stop the write even when the collection itself is available.
  for (const entry of required) {
    if (indexes.some(index => matches(index, entry))) continue;
    const [key, options] = entry;
    if (key._id === 1 || indexes.some(index => JSON.stringify(index.key) === JSON.stringify(key))) throw error;
    await model.collection.createIndex(key, options);
  }
  indexes = await list();
  if (!required.every(entry => indexes.some(index => matches(index, entry)))) throw error;
}

async function initialize(model) {
  try {
    await model.init();
  } catch (error) {
    report('init-' + model.modelName, error);
    if (error?.code === 8000) return recover(model, error);
    await model.createCollection();
    await model.createIndexes();
  }
}

function readyFor(model) {
  // Cache the concrete model, never the cross-workspace routing proxy.
  const selected = model.db.models[model.modelName];
  let ready = storage.get(selected);
  if (!ready) {
    ready = initialize(selected).catch(error => {
      storage.delete(selected);
      throw error;
    });
    storage.set(selected, ready);
  }
  return ready;
}

function prepareChatStorage(path) {
  if (['/read', '/preferences', '/conversation'].includes(path)) return readyFor(Read);
  if (['/channels', '/channels/:key/members'].includes(path)) return readyFor(Channel);
  return Promise.all([Channel, Post].map(readyFor));
}

module.exports = { observeChatStorage, prepareChatStorage, report, capacityError };
