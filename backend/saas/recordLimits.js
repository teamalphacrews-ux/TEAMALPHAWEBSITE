const { AsyncLocalStorage } = require('node:async_hooks');
const { recordLimit } = require('./entitlements');
const { growthLimits } = require('./growthPlans');
const { currentWorkspace } = require('./tenantContext');
const { DEFAULT_STUDIO_TIMEZONE } = require('../utils/studioDay');

const modules = {
  Lead: 'enquiries', StudioContact: 'clients', StudioProject: 'projects',
  Quotation: 'quotations', Invoice: 'invoices',
};

function limitError(key, limit, { resetsAt, timeZone }) {
  return Object.assign(new Error(
    `Your studio has reached its monthly limit of ${limit} ${key}. Try again next month or ask the studio owner to upgrade.`
  ), { status: 403, code: 'PLAN_UPGRADE_REQUIRED', feature: 'records', module: key, limit, resetsAt, timeZone });
}

function sendLimit(res, error) {
  if (error?.code !== 'PLAN_UPGRADE_REQUIRED' || error.feature !== 'records') return false;
  const { code, feature, module, limit, resetsAt, timeZone } = error;
  res.status(403).json({ error: error.message, code, feature, module, limit, resetsAt, timeZone });
  return true;
}

// Find the first instant of a local calendar month, including zones whose
// offset changes at midnight. The key is independent of the offset and plan.
function monthPeriod(timeZone, now = new Date()) {
  timeZone ||= DEFAULT_STUDIO_TIMEZONE;
  let formatter;
  try { formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }); }
  catch { return monthPeriod(DEFAULT_STUDIO_TIMEZONE, now); }
  const monthAt = instant => {
    const parts = Object.fromEntries(formatter.formatToParts(instant).map(p => [p.type, p.value]));
    return Number(parts.year) * 12 + Number(parts.month) - 1;
  };
  const boundary = month => {
    const utc = Date.UTC(Math.floor(month / 12), month % 12, 1);
    let low = utc - 86400000, high = utc + 86400000;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (monthAt(middle) < month) low = middle + 1;
      else high = middle;
    }
    return new Date(low);
  };
  const month = monthAt(now);
  return { key: `${Math.floor(month / 12)}-${String(month % 12 + 1).padStart(2, '0')}`,
    timeZone, startsAt: boundary(month), resetsAt: boundary(month + 1) };
}

// Once a studio starts metering, pin its reset clock beside the counters.
// A preference change or tenant data reset must not create a second allowance.
async function currentPeriod(workspace, session) {
  if (workspace.recordTimeZone) return monthPeriod(workspace.recordTimeZone);
  const config = await require('../models/StudioConfig').findOne({ key: 'studio' }, 'timezone', { session }).lean();
  return monthPeriod(config?.timezone);
}

// On rollout seed from this month's existing records. After the first write
// the registry count is authoritative, independent of deletes or a studio reset.
const existing = (Model, period, session) => Model.collection.countDocuments(
  { createdAt: { $gte: period.startsAt, $lt: period.resetsAt } }, { session },
);

async function usage(req) {
  const { hasModule } = require('../utils/moduleAccess');
  const workspace = await require('./models').Workspace.findOne({
    _id: req.saas.workspace._id, databaseName: currentWorkspace().databaseName, state: 'active',
  }).select('planId planEdition +recordUsage +recordTimeZone').lean();
  if (!workspace) throw new Error('Record workspace is unavailable.');
  const limit = recordLimit(workspace);
  const period = await currentPeriod(workspace);
  const used = {};
  await Promise.all(Object.entries(modules).map(async ([model, key]) => {
    if (!hasModule(req.user, key === 'clients' ? 'contacts' : key)) return;
    used[key] = workspace.recordUsage?.[period.key]?.[key] ?? await existing(require('../models/' + model), period);
  }));
  const limits = growthLimits(workspace);
  return { ...(limits && { limits }), limit: Number.isFinite(limit) ? limit : null, used, resetsAt: period.resetsAt, timeZone: period.timeZone };
}

// A studio reset clears raw tenant collections. Seed any missing usage before
// the reset deletes pre-rollout rows. The caller already owns the workspace
// write lock, and both changes roll back if any cleanup step fails.
async function preserveUsageBeforeReset(session) {
  const { Workspace } = require('./models');
  const identity = currentWorkspace();
  const filter = { _id: identity._id, databaseName: identity.databaseName };
  const workspace = await Workspace.findOne(filter, '+recordUsage +recordTimeZone', { session }).lean();
  const period = await currentPeriod(workspace, session);
  const baseline = workspace.recordTimeZone ? {} : { recordTimeZone: period.timeZone };
  for (const [model, key] of Object.entries(modules)) {
    if (workspace.recordUsage?.[period.key]?.[key] !== undefined) continue;
    baseline[`recordUsage.${period.key}.${key}`] = await existing(require('../models/' + model), period, session);
  }
  if (Object.keys(baseline).length)
    await Workspace.updateOne(filter, { $set: baseline }, { session, timestamps: false });
}

// Only server-verified backup/recovery snapshots may bypass a creation charge.
// This is never controlled by document values or request-supplied options.
const recovery = new AsyncLocalStorage();
const restoringRecords = fn => recovery.run(true, fn);

// Serialize on the workspace row, including across concurrent requests, plan
// changes and multi-record conversions. The counter and tenant insert commit
// together or roll back together. No customer IDs or data enter the registry.
async function lockWorkspace(Model, session) {
  const identity = currentWorkspace();
  if (!identity || identity.databaseName !== Model.db.name) throw new Error('Missing record workspace.');
  const { Workspace } = require('./models');
  const workspace = await Workspace.findOneAndUpdate(
    { _id: identity._id, databaseName: identity.databaseName, state: 'active' },
    { $inc: { recordRevision: 1 } }, { session, new: true, timestamps: false },
  ).select('planId planEdition +recordUsage +recordTimeZone').lean();
  if (!workspace) throw new Error('Record workspace is unavailable.');
  return workspace;
}

async function meteredWrite(Model, method, args, options, write, session) {
  const { Workspace } = require('./models');
  const workspace = await lockWorkspace(Model, session);
  const period = await currentPeriod(workspace, session);
  const key = modules[Model.modelName];
  const stored = workspace.recordUsage?.[period.key]?.[key];
  const used = stored ?? await existing(Model, period, session);
  const limit = recordLimit(workspace, key);
  const isFindUpsert = method === 'findOneAndUpdate' || method === 'findOneAndReplace';
  const restoring = method === 'insertMany' && recovery.getStore();
  const added = method === 'insertOne' ? 1 : method === 'insertMany' && !restoring ? args[0].length : 0;
  if (added && used + added > limit) throw limitError(key, limit, period);
  const result = await write.call(Model.collection, ...args, {
    ...options, session, ...(isFindUpsert && { includeResultMetadata: true }),
  });
  // Matched upserts, edits and retries do not use another slot. Capture actual
  // inserts for mixed bulk operations, even when deletes are in the same batch.
  let count = added;
  if (isFindUpsert) count = Number(result.lastErrorObject?.upserted != null);
  else if (method === 'bulkWrite') count = result.insertedCount + result.upsertedCount;
  else if (options.upsert) count = result.upsertedCount;
  if (count && used + count > limit) throw limitError(key, limit, period);
  if (count || stored === undefined || !workspace.recordTimeZone) await Workspace.updateOne({ _id: workspace._id },
    { $set: { recordTimeZone: period.timeZone, [`recordUsage.${period.key}.${key}`]: used + count } }, { session, timestamps: false });
  return isFindUpsert && !options.includeResultMetadata ? result.value : result;
}

// Bind once below Mongoose save/create/insertMany and query middleware on the
// tenant collection only. Include deletes so a first deletion after rollout
// cannot erase a creation before its month's usage has been seeded.
function installRecordLimits(Model) {
  if (!Model?.collection || !Object.hasOwn(modules, Model.modelName)) return;
  const upserts = ['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'replaceOne'];
  for (const method of ['insertOne', 'insertMany', 'bulkWrite', 'deleteOne', 'deleteMany', 'findOneAndDelete', ...upserts]) {
    const write = Model.collection[method];
    Model.collection[method] = function (...args) {
      const update = upserts.includes(method);
      if (update && !args[2]?.upsert) return write.apply(this, args);
      const options = args.length > (update ? 2 : 1) ? args.pop() ?? {} : {};
      const run = session => meteredWrite(Model, method, args, options, write, session);
      if (options.session?.inTransaction()) return run(options.session);
      if (options.session) return options.session.withTransaction(() => run(options.session));
      return Model.db.transaction(run);
    };
  }
}

module.exports = { lockWorkspace, installRecordLimits, preserveUsageBeforeReset, sendLimit, usage, monthPeriod, restoringRecords };
