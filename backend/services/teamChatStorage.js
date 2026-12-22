const { Channel, Post, Read } = require('../models/TeamChat');

// Model.init() can retain an initial connection or index failure for the
// lifetime of a process. Scope recovery to the selected tenant connection,
// coalesce concurrent requests and never drop or replace existing indexes.
const storage = new WeakMap();
const inspected = new WeakSet();
const errorTypes = new Set(['MongoServerError', 'MongoNetworkError', 'MongoServerSelectionError',
  'MongoNetworkTimeoutError', 'MongooseError', 'CastError', 'TypeError', 'ValidationError', 'RangeError']);

// Never include error text, values, request URLs, identifiers or credentials.
function report(stage, error) {
  const kind = errorTypes.has(error?.name) ? error.name : 'Error';
  const code = Number.isSafeInteger(error?.code) ? error.code : 0;
  console.error('Team chat failure', stage, kind, code);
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

async function initialize(model) {
  try {
    await model.init();
  } catch (error) {
    report('init-' + model.modelName, error);
    await model.createCollection();
    await model.createIndexes();
  }
}

function prepareChatStorage() {
  const db = Channel.db;
  let ready = storage.get(db);
  if (!ready) {
    ready = Promise.all([Channel, Post, Read].map(initialize)).catch(error => {
      storage.delete(db);
      throw error;
    });
    storage.set(db, ready);
  }
  return ready;
}

module.exports = { observeChatStorage, prepareChatStorage, report };
