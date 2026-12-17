const { templateLimit } = require('./entitlements');
const { lockWorkspace } = require('./recordLimits');

const libraries = { QuoteTemplate: 'quoteTemplates', StudioConfig: 'productionTemplates' };

async function templateIds(Model, session) {
  if (Model.modelName === 'QuoteTemplate') {
    const rows = await Model.collection.find({ archived: { $ne: true } }, { session, projection: { _id: 1 } }).toArray();
    return rows.map(row => String(row._id));
  }
  const config = await Model.collection.findOne({ key: 'studio' }, {
    session, projection: { 'productionDefaults.templates.id': 1 },
  });
  return config?.productionDefaults?.templates?.map(template => template.id) || [];
}

// The same workspace lock as record creation keeps concurrent saves and plan
// changes ordered. Compare IDs so a downgrade never discards templates or
// prevents edits, but an over-limit library cannot gain a new template.
async function guardedWrite(Model, write, args, options, session) {
  const workspace = await lockWorkspace(Model, session);
  const limit = templateLimit(workspace);
  const before = Number.isFinite(limit) && new Set(await templateIds(Model, session));
  const result = await write.call(Model.collection, ...args, { ...options, session });
  if (before) {
    const after = await templateIds(Model, session);
    if (after.length > limit && (after.length > before.size || after.some(id => !before.has(id)))) {
      const kind = Model.modelName === 'QuoteTemplate' ? 'quote' : 'production';
      throw Object.assign(new Error(
        `Your plan includes ${limit} ${kind} templates. Remove an existing template or upgrade to add more.`
      ), {
        code: 'PLAN_UPGRADE_REQUIRED', status: 403, feature: libraries[Model.modelName],
        limit, requiredPlan: after.length > templateLimit({ planId: 'studio' }) ? 'scale' : 'studio',
      });
    }
  }
  return result;
}

function touchesLibrary(Model, method, args, options) {
  if (method === 'bulkWrite') return true;
  const quote = Model.modelName === 'QuoteTemplate';
  if (method === 'insertOne' || method === 'insertMany') {
    const rows = method === 'insertOne' ? [args[0]] : args[0];
    // New workspaces and resets install an empty studio configuration.
    return rows.some(row => quote ? !row.archived : row.productionDefaults?.templates?.length);
  }
  const changes = args[1];
  if ((quote && options.upsert) || Array.isArray(changes) || method === 'replaceOne' || method === 'findOneAndReplace') return true;
  const key = quote ? 'archived' : 'productionDefaults';
  return Object.entries(changes).some(([operator, fields]) =>
    operator === '$rename' || Object.keys(fields || {}).some(path => {
      // Mongoose attaches an empty production library to all settings upserts.
      if (!quote && operator === '$setOnInsert' && path === key && !fields[key]?.templates?.length) return false;
      return path === key || path.startsWith(key + '.');
    }));
}

// Install on tenant collections only, covering the quote editor, template
// library, settings, bulk imports and recovery inside its existing transaction.
function installTemplateLimits(Model) {
  if (!Model?.collection || !Object.hasOwn(libraries, Model.modelName)) return;
  const mutations = ['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'replaceOne'];
  for (const method of ['insertOne', 'insertMany', 'bulkWrite', ...mutations]) {
    const write = Model.collection[method];
    const optionIndex = mutations.includes(method) ? 2 : 1;
    Model.collection[method] = function (...args) {
      const options = args[optionIndex] ?? {};
      if (!touchesLibrary(Model, method, args, options)) return write.apply(this, args);
      const inputs = args.slice(0, optionIndex);
      const run = session => guardedWrite(Model, write, inputs, options, session);
      if (options.session?.inTransaction()) return run(options.session);
      if (options.session) return options.session.withTransaction(() => run(options.session));
      return Model.db.transaction(run);
    };
  }
}

module.exports = { installTemplateLimits };
