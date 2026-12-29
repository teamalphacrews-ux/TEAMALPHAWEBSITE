const { createHash, createHmac, randomUUID } = require('node:crypto');
const Receipt = require('../models/ManualCreationReceipt');
const { currentWorkspace } = require('../saas/tenantContext');
const Lease = require('../models/StudioOperationLease');
const initialized = new WeakMap();

// Some studios predate manual receipts. Their first save must not require the
// database provider to allocate another collection. Keep receipts in the same
// studio and transaction as the record, never in the account registry.
async function receiptStore(connection) {
  const dedicated = connection.models.ManualCreationReceipt;
  const workspace = currentWorkspace();
  if (!workspace) {
    await dedicated.createCollection();
    return { primary: dedicated };
  }
  if (connection.name !== workspace.databaseName || Lease.db !== connection) {
    throw new Error('Unexpected receipt database.');
  }
  // All API instances must choose the same unique key, even if an older
  // instance creates the dedicated collection later. Only read old receipts.
  // The operation store's TTL index ignores rows without an expiresAt date.
  const primary = connection.models.WorkspaceCreationReceipt ||
    connection.model('WorkspaceCreationReceipt', dedicated.schema, Lease.collection.name);
  return { primary, legacy: dedicated };
}

function prepareManualCreation() {
  const connection = Receipt.db;
  if (!initialized.has(connection)) {
    const ready = receiptStore(connection).catch(exception => {
      initialized.delete(connection);
      throw exception;
    });
    initialized.set(connection, ready);
  }
  return initialized.get(connection);
}

function error(status, text) {
  return Object.assign(new Error(text), { status });
}

function ordered(_key, value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  }
  return value;
}

async function manualCreation(req, Model, create) {
  const key = req.body?.creationKey;
  if (key === undefined) return { record: await create(), replayed: false };
  if (typeof key !== 'string' || !/^[a-f0-9]{32}$/.test(key)) {
    throw error(400, 'Invalid creation key.');
  }
  try {
    return await keyedCreation(req, Model, create, key);
  } catch (exception) {
    if (exception.status || exception.code === 11000 ||
        ['ValidationError', 'CastError'].includes(exception.name)) throw exception;
    // The provider message can include client details. Log only a support
    // reference, the server-owned model name and the numeric driver code.
    const reference = randomUUID().slice(0, 8);
    console.error('Manual save failed', reference, Model.modelName,
      Number.isSafeInteger(exception.code) ? exception.code : 0);
    throw error(503, 'We couldn’t confirm this save. Retry in this form. If it still fails, give support this reference: ' + reference);
  }
}

async function keyedCreation(req, Model, create, key) {
  const receiptId = createHash('sha256').update(JSON.stringify([req.user.id, key])).digest('hex');
  // A random submission key protects even credential-containing requests from offline guessing.
  // Store only its derived receipt ID and a digest, never the body or raw key.
  const fingerprint = createHmac('sha256', key).update(JSON.stringify(
    [Model.modelName, req.params?.id || '', req.body], ordered,
  )).digest('hex');

  // Personal reset/replacement increments the generation while individual Recovery restores keep it.
  const dataVersion = req.studioDataVersion ?? 0;
  async function replay(receipt, session) {
    if (receipt.dataVersion !== dataVersion) throw error(410, 'Workspace data was replaced. Start a new submission.');
    if (receipt.fingerprint !== fingerprint) throw error(409, 'This submission already created a different record. Refresh to review it before starting another.');
    const record = await Model.findById(receipt.recordId, null, { session });
    if (!record) throw error(410, 'The previously created record was removed.');
    return { record, replayed: true };
  }
  const { primary, legacy } = await prepareManualCreation();
  if (primary.db !== Model.db) throw new Error('Unexpected record database.');
  const id = legacy ? 'create:' + receiptId : receiptId;
  async function previousReceipt(session) {
    const receipt = await primary.findById(id, null, { session });
    return receipt || legacy?.findById(receiptId, null, { session });
  }
  try {
    return await Model.db.transaction(async session => {
      const previous = await previousReceipt(session);
      if (previous) return replay(previous, session);
      const record = await create(session);
      await primary.create([{ _id: id, fingerprint, dataVersion, recordId: record._id }], { session });
      return { record, replayed: false };
    });
  } catch (exception) {
    if (exception.code === 11000) {
      // A parallel submission may have won since the transaction's snapshot was taken.
      const winner = await previousReceipt();
      if (winner) return replay(winner);
    }
    throw exception;
  }
}

module.exports = { manualCreation, prepareManualCreation };
