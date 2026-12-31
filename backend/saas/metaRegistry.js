'use strict';

const { currentWorkspace } = require('./tenantContext');

// The pilot is restricted to a marked disposable single-member development
// replica. It cannot opt an ordinary installation into subscriber connections.
function sandbox(env) {
  if (env.SAAS_ENABLED !== 'true' || env.STUDIO_META_ENABLED !== 'true' ||
      env.NODE_ENV !== 'development' || env.STUDIO_CONNECT_SIMULATION === 'true' ||
      env.STUDIO_LOCAL_PREVIEW === 'true' || !/^[a-f0-9]{32}$/.test(env.STUDIO_META_SANDBOX_ID || '')) return null;
  const match = /^mongodb:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/test_(platform_[a-f0-9]{16})\?replicaSet=\2$/.exec(env.MONGO_URI || '');
  if (!match || Number(match[1]) > 65535) return null;
  return { port: Number(match[1]), name: 'test_' + match[2], setName: match[2], marker: env.STUDIO_META_SANDBOX_ID };
}

// An invalid or mixed rollout must not fall back to a different database policy.
function connectionMode(env) {
  if (env.STUDIO_META_ROLLOUT === undefined || env.STUDIO_META_ROLLOUT === '')
    return sandbox(env) ? 'sandbox' : null;
  return env.STUDIO_META_ROLLOUT === 'subscribers' &&
    require('./metaRelease').subscriberMode(env) === true ? 'subscribers' : null;
}

function denied() {
  throw Object.assign(new Error('Isolated studio database required.'), { code: 'META_SANDBOX', status: 503, ambiguous: false });
}

async function verifySandbox(connection, env) {
  const expected = sandbox(env);
  if (!expected || connection.readyState !== 1 || connection.host !== '127.0.0.1' ||
      connection.port !== expected.port || connection.name !== expected.name ||
      connection.db?.databaseName !== expected.name) denied();
  const hello = await connection.db.admin().command({ hello: 1 });
  if (hello.setName !== expected.setName || !hello.isWritablePrimary || hello.hosts?.length !== 1 ||
      hello.hosts[0] !== '127.0.0.1:' + expected.port || hello.arbiters?.length || hello.passives?.length) denied();
  const marker = await connection.db.collection('studio_meta_sandbox').findOne({
    _id: expected.marker, disposable: true, replica: expected.setName,
  }, { projection: { _id: 1 } });
  if (marker?._id !== expected.marker) denied();
}

async function verifyDatabase(connection, env, mode) {
  if (mode === 'subscribers') return require('./metaRelease').verifySubscriberDatabase(connection, env);
  if (mode === 'sandbox') return verifySandbox(connection, env);
  denied();
}

function registryModels(mongoose) {
  const options = { autoCreate: false, autoIndex: false, strict: 'throw', versionKey: false };
  // This global directory contains routing metadata, never a token or PIN.
  const directory = new mongoose.Schema({
    _id: { type: String, match: /^[a-f0-9]{24}$/ },
    ownerId: { type: String, required: true }, resetRevision: { type: Number, required: true },
    generation: { type: String, match: /^[a-f0-9]{32}$/, required: true },
    state: { type: String, enum: ['pending', 'verifying', 'activating', 'active', 'attention'], required: true },
    mode: { type: String, enum: ['coexistence', 'new', 'test'], required: true },
    history: Boolean, acknowledgedAt: Number, expiresAt: Date,
    stateHash: { type: String, select: false }, sessionHash: { type: String, select: false },
    setupHash: { type: String, select: false, match: /^[a-f0-9]{64}$/ },
    businessAccountId: String, phoneNumberId: String, portfolioId: String,
    displayPhone: String, connectedAt: Number, syncRequestedAt: Number,
    intakeRevision: { type: Number, select: false },
    historyRequest: { type: String, maxlength: 256, select: false },
    contactRequest: { type: String, maxlength: 256, select: false },
  }, options);
  for (const field of ['phoneNumberId', 'businessAccountId']) {
    directory.index({ [field]: 1 }, { unique: true, partialFilterExpression: { [field]: { $type: 'string' } } });
  }
  // Only pending/verifying records have this field. Atomic reservation clears it.
  directory.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  const credential = new mongoose.Schema({
    _id: { type: String, match: /^[a-f0-9]{32}$/ },
    sealed: { type: String, select: false, required: true, maxlength: 32768 },
  }, { ...options, toJSON: { transform(_doc, value) { delete value.sealed; return value; } } });
  const Binding = mongoose.connection.models.SaaSMetaBinding ||
    mongoose.connection.model('SaaSMetaBinding', directory, 'saas_meta_bindings');
  const Credential = mongoose.models.MetaBusinessCredential ||
    mongoose.model('MetaBusinessCredential', credential, 'meta_business_credentials');
  return { Binding, Credential };
}

const conflict = () => Object.assign(new Error('Connection changed.'), { code: 'META_CONFLICT', status: 409, ambiguous: false });
function createMetaRegistry({ env, mongoose = require('mongoose') }) {
  const { Binding, Credential } = registryModels(mongoose);
  const connection = mongoose.connection;
  const mode = connectionMode(env), uri = env.MONGO_URI;
  const configured = () => mode !== null && connectionMode(env) === mode && env.MONGO_URI === uri;
  let indexes, initialized = false;
  const tenant = id => {
    const workspace = currentWorkspace();
    if (!initialized || !configured() || !workspace || workspace._id !== id ||
        Credential.db.name !== workspace.databaseName || !/^[a-f0-9]{24}$/.test(String(workspace.ownerAccountId))) denied();
    return workspace;
  };
  const scoped = id => {
    const workspace = tenant(id);
    return { _id: id, ownerId: String(workspace.ownerAccountId), resetRevision: workspace.resetRevision ?? 0 };
  };
  const transaction = work => connection.transaction(work, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  const check = async () => {
    if (!configured()) denied();
    await verifyDatabase(connection, env, mode);
    if (!configured()) denied();
  };
  async function ready() {
    await check();
    if (!indexes) indexes = Binding.createIndexes().catch(error => { indexes = undefined; throw error; });
    await indexes;
    initialized = true;
  }
  async function replace(query, update, options = {}) {
    const row = await Binding.findOneAndUpdate(query, update, { returnDocument: 'after', runValidators: true, ...options }).lean();
    if (!row) throw conflict();
    return row;
  }
  return {
    ready, check,
    async begin(id, lease, now) {
      const scope = scoped(id);
      // A duplicate _id is a concurrent attempt or an existing connection.
      // Do not invalidate another browser's unexpired session.
      return replace({ ...scope, expiresAt: { $lte: new Date(now) } },
        { $set: lease }, { upsert: true, setDefaultsOnInsert: false });
    },
    claim(id, proof, now) {
      return replace({ ...scoped(id), ...proof, state: 'pending', expiresAt: { $gt: new Date(now) } },
        { $set: { state: 'verifying' }, $unset: { stateHash: 1, sessionHash: 1, setupHash: 1 } });
    },
    async cancel(id, proof) {
      const result = await Binding.deleteOne({ ...scoped(id), ...proof, state: 'pending' });
      if (result.deletedCount !== 1) throw conflict();
    },
    async abandon(id, generation) {
      await Binding.deleteOne({ ...scoped(id), generation, state: 'verifying' });
    },
    async reserve(id, generation, assets, sealed, now) {
      const scope = scoped(id);
      await Credential.createCollection();
      return transaction(async session => {
        const row = await replace({ ...scope, generation, state: 'verifying', expiresAt: { $gt: new Date(now) } },
          { $set: { ...assets, state: 'activating', connectedAt: now }, $unset: { expiresAt: 1 } }, { session });
        await Credential.create([{ _id: generation, sealed }], { session, ordered: true });
        return row;
      });
    },
    activate(id, generation, syncRequestedAt, requests) {
      return replace({ ...scoped(id), generation, state: 'activating' },
        { $set: { state: 'active', ...(syncRequestedAt && { syncRequestedAt,
          historyRequest: requests.history, contactRequest: requests.smb_app_state_sync }) } });
    },
    async attention(id, generation, { activatingOnly = false } = {}) {
      await Binding.updateOne({ ...scoped(id), generation, state: activatingOnly ? 'activating' : { $in: ['active', 'activating'] } },
        { $set: { state: 'attention' } });
    },
    // A snapshot read or a same-value update cannot serialize content
    // writes with concurrent removal. Touch only the existing route in the
    // tenant batch's transaction. A retry checks the current generation
    // again. No counter or message details are sent to the caller.
    async fenceIntake(binding, session) {
      if (session?.inTransaction?.() !== true || session.client !== connection.getClient()) denied();
      const { studioId, generation, portfolioId, businessAccountId, phoneNumberId, mode } = binding;
      if (typeof generation !== 'string' || !/^[a-f0-9]{32}$/.test(generation) ||
          ![portfolioId, businessAccountId, phoneNumberId].every(id => typeof id === 'string' && /^\d{5,30}$/.test(id)) ||
          !['new', 'coexistence', 'test'].includes(mode)) denied();
      const filter = { ...scoped(studioId), generation, portfolioId, businessAccountId,
        phoneNumberId, mode, state: { $in: ['active', 'activating'] } };
      const result = await Binding.updateOne(filter, { $inc: { intakeRevision: 1 } }, { session });
      if (result.matchedCount === 0) return false;
      if (result.modifiedCount !== 1) denied();
      return true;
    },
    get(id) { return Binding.findOne(scoped(id)).lean(); },
    // Only the verified callback dispatcher may look up a tenant by assets.
    lookup(businessAccountId, phoneNumberId, { includeOptOuts = false } = {}) {
      if (!initialized || !configured() || typeof businessAccountId !== 'string' || !/^\d{5,30}$/.test(businessAccountId) ||
          (phoneNumberId !== undefined && (typeof phoneNumberId !== 'string' || !/^\d{5,30}$/.test(phoneNumberId)))) denied();
      return Binding.findOne({ businessAccountId, ...(phoneNumberId && { phoneNumberId }),
        state: { $in: includeOptOuts ? ['active', 'activating', 'attention'] : ['active', 'activating'] } }).lean();
    },
    async credential(id, generation) {
      tenant(id);
      const row = await Credential.findById(generation).select('+sealed').lean();
      if (!row?.sealed) throw conflict();
      return row.sealed;
    },
    async rewrap(id, generation, sealed, next) {
      tenant(id);
      const result = await Credential.updateOne({ _id: generation, sealed }, { $set: { sealed: next } }, { runValidators: true });
      if (result.matchedCount !== 1) throw conflict();
    },
    async disconnect(id, generation) {
      const scope = scoped(id);
      return transaction(async session => {
        const result = await Binding.deleteOne({ ...scope, generation }, { session });
        if (result.deletedCount !== 1) throw conflict();
        await Credential.deleteOne({ _id: generation }, { session });
      });
    },
  };
}

// The existing reset transaction already clears all tenant collections. Retire
// the matching route as well, even when the UI was disabled since connecting.
async function forgetSandboxRoute(id, session, env = process.env, connection = require('mongoose').connection) {
  if (!env.STUDIO_META_SANDBOX_ID && env.STUDIO_META_ROLLOUT !== 'subscribers') return;
  const config = { ...env, STUDIO_META_ENABLED: 'true' };
  const mode = connectionMode(config);
  const studioId = typeof id === 'string' ? id : id?.toHexString?.();
  if (!mode || typeof studioId !== 'string' || !/^[a-f0-9]{24}$/.test(studioId) ||
      (currentWorkspace() && currentWorkspace()._id !== studioId) ||
      !session?.client || session.inTransaction?.() !== true || session.client !== connection.getClient()) denied();
  await verifyDatabase(connection, config, mode);
  await connection.db.collection('saas_meta_bindings').deleteOne({ _id: studioId }, { session });
}

module.exports = { sandbox, verifySandbox, connectionMode, registryModels, createMetaRegistry, forgetSandboxRoute };
