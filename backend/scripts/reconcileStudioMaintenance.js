// Offline commercial operator tool. Never call this from HTTP, a worker or startup.
// A quiet database alone cannot prove that a paused process won't resume.
const { parseArgs } = require('node:util');
const { MongoClient, ObjectId } = require('mongoose').mongo;
const { workspaceDatabase } = require('../saas/tenantContext');

async function reconcileStudioMaintenance(registry, { workspace, revision, apply, stopped, backedUp }) {
  const key = workspaceDatabase(workspace);
  if (apply && (!stopped || !backedUp || !Number.isSafeInteger(revision) || revision < 0))
    throw Error('Confirm shutdown, backup and revision before repair.');
  const target = await registry.collection('saasworkspaces').findOne({
    _id: new ObjectId(workspace), databaseName: key, state: 'active',
  }, { projection: { resetRevision: 1, resetCleanupPending: 1 } });
  const states = registry.collection('studioarchivestates');
  const state = target && await states.findOne({ _id: key });
  if (!state || !Number.isSafeInteger(state.dataVersion) || state.dataVersion < 0 ||
      state.dataVersion !== (target.resetRevision ?? 0) || !Array.isArray(state.readers) ||
      Boolean(state.resetCleanupPending) !== Boolean(target.resetCleanupPending))
    throw Error('Cannot confirm studio maintenance state.');
  const now = Date.now();
  const expired = state.readers.filter(row => row.expiresAt instanceof Date && row.expiresAt.getTime() <= now);
  // Match the owner's review. The next normal admission reclaims an
  // abandoned passive read, so it does not justify an offline repair.
  const blocked = state.uncertainReaders === true ||
    expired.some(row => row.phase !== 'passive' || row.dataVersion !== state.dataVersion);
  const maintenance = Boolean(state.maintenanceToken) || state.maintenanceUntil != null;
  const summary = { workspace, revision: state.dataVersion, blocked, maintenance,
    readers: state.readers.length, expired: expired.length, applied: false };
  if (!apply) return summary;
  if (state.dataVersion !== revision || maintenance || expired.length !== state.readers.length)
    throw Error('Active maintenance, active readers or a revision change prevent repair.');
  if (!blocked) return summary;
  // Match the complete observed lease list. A new or renewed reader cancels
  // the repair. No business records, maintenance tokens or versions change.
  const result = await states.updateOne({
    _id: key, dataVersion: revision, readers: state.readers,
    // Some older rows predate this flag. Match its observed absence exactly.
    uncertainReaders: Object.hasOwn(state, 'uncertainReaders') ? state.uncertainReaders : { $exists: false },
    maintenanceToken: null, maintenanceUntil: null,
  }, { $set: { uncertainReaders: false, readers: [] } }, { writeConcern: { w: 'majority' } });
  if (result.modifiedCount !== 1 || !await states.findOne({
    _id: key, dataVersion: revision, uncertainReaders: false, readers: [], maintenanceToken: null, maintenanceUntil: null,
  })) throw Error('Could not verify maintenance repair.');
  return { ...summary, applied: true, blocked: false, readers: 0, expired: 0 };
}

function maintenanceOptions(args) {
  const { values, tokens } = parseArgs({ args, tokens: true, options: {
    workspace: { type: 'string' }, revision: { type: 'string' }, apply: { type: 'boolean' },
    'all-processes-stopped': { type: 'boolean' }, 'backup-verified': { type: 'boolean' },
  } });
  const names = tokens.filter(token => token.kind === 'option').map(token => token.name);
  if (new Set(names).size !== names.length || !/^[a-f0-9]{24}$/.test(values.workspace || '') ||
      (values.apply && (!/^\d+$/.test(values.revision || '') || !Number.isSafeInteger(Number(values.revision)) ||
        !values['all-processes-stopped'] || !values['backup-verified'])))
    throw Error('Specify one workspace and verify all repair prerequisites.');
  return values;
}

async function main() {
  const values = maintenanceOptions(process.argv.slice(2));
  if (process.env.SAAS_ENABLED !== 'true' || !process.env.MONGO_URI)
    throw Error('Commercial registry and one explicit studio are required.');
  const client = new MongoClient(process.env.MONGO_URI, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    console.log(JSON.stringify(await reconcileStudioMaintenance(client.db(), {
      workspace: values.workspace, revision: Number(values.revision), apply: values.apply,
      stopped: values['all-processes-stopped'], backedUp: values['backup-verified'],
    })));
  } finally { await client.close(); }
}

if (require.main === module) main().catch(() => {
  console.error('Studio maintenance could not be verified. Check the registry, exact studio ID, revision and offline prerequisites.');
  process.exitCode = 1;
});
module.exports = { reconcileStudioMaintenance, maintenanceOptions };
