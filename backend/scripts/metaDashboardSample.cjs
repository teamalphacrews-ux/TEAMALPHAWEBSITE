'use strict';

// Receive-only dashboard diagnostic. It has no access token, Graph client,
// account subscription, external database parameter or outbound message route.
const { randomBytes } = require('node:crypto');
const { isolatedRegistry } = require('../tests/metaReplicaFixture');

async function recordSample() {
  const cleanups = [];
  try {
    const { registry, mongoose } = await isolatedRegistry({ after: fn => cleanups.unshift(fn) });
    const { workspaceDatabase, runInWorkspace } = require('../saas/tenantContext');
    const { createMetaInbox } = require('../services/metaInbox');
    const { Message } = require('../models/MetaInbox').metaInboxModels(mongoose);
    const studioId = randomBytes(12).toString('hex');
    const studio = { _id: studioId, databaseName: workspaceDatabase(studioId), state: 'active',
      ownerAccountId: randomBytes(12).toString('hex'), name: 'Dashboard sample', resetRevision: 0 };
    const binding = { studioId, portfolioId: '710001', businessAccountId: '720001', phoneNumberId: '730001',
      mode: 'test', connectedAt: 1, generation: randomBytes(16).toString('hex') };
    const buffer = [];
    let total = 0;
    for await (const piece of process.stdin) {
      if ((total += piece.length) > 1024) throw new Error();
      buffer.push(piece);
    }
    const sample = JSON.parse(Buffer.concat(buffer).toString('utf8'));
    if (sample?.id !== 'ABGGFlA5Fpa' || sample?.body !== 'this is a text message' ||
        !/^[1-9][0-9]{8,10}$/.test(sample.timestamp)) throw new Error();
    // Use synthetic routing IDs, retaining only the signed, known sample text,
    // sample ID and timestamp. Dashboard fixtures can be historical.
    const event = { field: 'messages', value: { messaging_product: 'whatsapp',
      metadata: { phone_number_id: binding.phoneNumberId }, messages: [{
        id: sample.id, from: '12025550100', timestamp: sample.timestamp, type: 'text', text: { body: sample.body },
      }] } };
    await registry.check();
    await runInWorkspace(studio, async () => {
      const inbox = createMetaInbox();
      await inbox.ready();
      await inbox.receive(binding, event);
      const { threads } = await inbox.list(binding);
      const msg = threads[0]?.messages[0];
      if (threads.length !== 1 || threads[0].unread !== 1 || threads[0].messages.length !== 1 ||
          msg?.direction !== 'in' || msg.status !== 'received' || msg.text !== sample.body) throw new Error();
      const db = mongoose.connection.getClient().db(studio.databaseName);
      if (await db.collection(Message.collection.name).countDocuments({ _id: msg.id, text: sample.body }) !== 1 ||
          await mongoose.connection.db.collection(Message.collection.name).countDocuments() !== 0) throw new Error();
    });
  } finally {
    for (const close of cleanups) await close();
  }
}

if (require.main === module) recordSample().catch(() => { process.exitCode = 1; });
