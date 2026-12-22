const { currentWorkspace } = require('./tenantContext');
const gate = require('../services/studioArchiveGate');
const { inTransaction, MODEL_NAMES, safeValue } = require('../services/studioRecovery');
const { stageBackup } = require('./workspaceResetBackupFile');

// This optional JSON copy is never imported by the recovery or restore flows.
const BUSINESS_MODELS = [...MODEL_NAMES, 'DriveGallery', 'GalleryEvent', 'Notification'];
const MAX_EXPORT_BYTES = 128 * 1024 * 1024;
const EXCLUSIONS = ['Uploaded files and originals', 'Accounts, sessions and credentials', 'Integrations and recovery history', 'Internal team chat'];
// Bound temporary storage to four exports per process, one per studio.
const MAX_ACTIVE_EXPORTS = 4;
const active = new Set();

function omitPrivateFields(key, value) {
  if (/api[_-]?key|private[_-]?key|access[_-]?key|passcode/i.test(key)) return undefined;
  if (typeof value === 'string' && /^\s*data:[^,]*,/i.test(value)) return undefined;
  return value;
}

async function* serialize(workspace, session, summary, signal) {
  const header = { format: 'studio-x-os-business-backup', version: 1, createdAt: new Date().toISOString(),
    workspace: { id: workspace._id, name: workspace.name }, includesFileContents: false };
  let buffer = JSON.stringify(header).slice(0, -1) + ',"collections":{';
  for (const name of BUSINESS_MODELS) {
    signal?.throwIfAborted();
    buffer += (name === BUSINESS_MODELS[0] ? '' : ',') + JSON.stringify(name) + ':[';
    const Model = require('../models/' + name);
    const cursor = Model.find().session(session).lean().cursor({ batchSize: 100 });
    let count = 0;
    try {
      for await (const row of cursor) {
        signal?.throwIfAborted();
        buffer += (count++ ? ',' : '') + JSON.stringify(safeValue(row), omitPrivateFields);
        // Batch small rows without retaining an entire collection in memory.
        if (buffer.length >= 65536) {
          yield Buffer.from(buffer);
          buffer = '';
        }
      }
    } finally {
      await cursor.close();
    }
    summary.counts[name] = count;
    summary.records += count;
    buffer += ']';
  }
  yield Buffer.from(buffer + '}}');
}

async function* measure(chunks, summary, estimate) {
  for await (const chunk of chunks) {
    summary.bytes += chunk.length;
    if (!estimate && summary.bytes > MAX_EXPORT_BYTES) {
      throw Object.assign(new Error('This copy exceeds 128 MiB. Contact Studio X OS support before resetting.'), {
        status: 413, code: 'WORKSPACE_RESET_BACKUP_TOO_LARGE',
      });
    }
    yield chunk;
  }
  summary.downloadable = summary.bytes <= MAX_EXPORT_BYTES;
}

// The caller verifies the active owner. Keep all reads in a single snapshot,
// finish any transaction retries, and verify the staged file before sending
// headers. A slow download must never keep a MongoDB transaction open.
async function withResetBackup({ estimate, signal }, send) {
  const workspace = currentWorkspace();
  if (!workspace) throw Object.assign(new Error('A studio workspace is required.'), { status: 403 });
  if (active.has(workspace._id) || active.size >= MAX_ACTIVE_EXPORTS) {
    throw Object.assign(new Error('A data copy is already being prepared. Try again shortly.'), { status: 429 });
  }
  active.add(workspace._id);
  let file;
  try {
    return await gate.withShared(async () => {
      const summary = await inTransaction(async session => {
        signal?.throwIfAborted();
        if (file) { await file.close(); file = null; }
        const result = { workspaceId: workspace._id, revision: workspace.resetRevision || 0,
          records: 0, bytes: 0, counts: {}, maxBytes: MAX_EXPORT_BYTES,
          includesFileContents: false, restorable: false, exclusions: EXCLUSIONS };
        const chunks = measure(serialize(workspace, session, result, signal), result, estimate);
        if (estimate) {
          for await (const _ of chunks) { /* Count the exact serialized bytes without staging a copy. */ }
        } else {
          file = await stageBackup(chunks, signal);
        }
        return result;
      });
      signal?.throwIfAborted();
      if (file) await file.verify(summary.bytes);
      // A long export may have missed a lease renewal. Recheck the same
      // passive lease and revision immediately before releasing any data.
      return gate.withShared(() => {
        signal?.throwIfAborted();
        return send(summary, file);
      }, { deferEffects: true });
    }, { deferEffects: true });
  } finally {
    active.delete(workspace._id);
    await file?.close();
  }
}

module.exports = { withResetBackup, MAX_EXPORT_BYTES };
