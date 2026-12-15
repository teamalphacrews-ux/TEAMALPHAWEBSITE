const { currentWorkspace } = require('./tenantContext');
const gate = require('../services/studioArchiveGate');
const { inTransaction, MAX_BYTES, MAX_RECORDS, MODEL_NAMES, safeValue } = require('../services/studioRecovery');

const BUSINESS_MODELS = [...MODEL_NAMES, 'DriveGallery', 'GalleryEvent', 'Notification'];
const tooLarge = () => Object.assign(
  new Error('The studio records exceed the size limit for a downloadable backup.'),
  { status: 413, code: 'WORKSPACE_RESET_BACKUP_TOO_LARGE' },
);

async function createResetBackup() {
  const workspace = currentWorkspace();
  if (!workspace) throw Object.assign(new Error('A studio workspace is required.'), { status: 403 });
  return gate.withShared(() => inTransaction(async session => {
    const collections = {};
    let count = 0;
    let bytes = 0;
    for (const name of BUSINESS_MODELS) {
      const Model = require('../models/' + name);
      const rows = [];
      const cursor = Model.find().limit(MAX_RECORDS - count + 1).session(session).lean().cursor();
      try {
        for await (const row of cursor) {
          const record = safeValue(row);
          bytes += Buffer.byteLength(JSON.stringify(record));
          if (++count > MAX_RECORDS || bytes > MAX_BYTES) throw tooLarge();
          rows.push(record);
        }
      } finally {
        await cursor.close();
      }
      collections[name] = rows;
    }
    const backup = { format: 'studio-x-os-business-backup', version: 1, createdAt: new Date().toISOString(),
      workspace: { id: workspace._id, name: workspace.name }, includesFileContents: false, collections };
    const content = JSON.stringify(backup);
    if (Buffer.byteLength(content) > MAX_BYTES) throw tooLarge();
    return content;
  }), { deferEffects: true });
}

module.exports = { createResetBackup };
