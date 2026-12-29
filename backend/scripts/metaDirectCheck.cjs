'use strict';

// This file is never imported by server.js or executed in CI. Run only with
// test secrets provided through a private pipe on an isolated development host.
const { setTimeout: delay } = require('node:timers/promises');
const { isolatedRegistry, optedIn } = require('../tests/metaReplicaFixture');

async function readInput(signal) {
  const chunks = [];
  let total = 0;
  try {
    for await (const chunk of require('node:stream').addAbortSignal(signal, process.stdin)) {
      if ((total += chunk.length) > 16384) throw new Error();
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally {
    for (const chunk of chunks) chunk.fill(0);
  }
}

async function run() {
  const cleanups = [];
  const t = { after: fn => cleanups.unshift(fn) };
  const end = new AbortController();
  const stop = () => end.abort();
  let stage = 'preflight';
  const signal = AbortSignal.any([end.signal, AbortSignal.timeout(12 * 60 * 1000)]);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    if (!optedIn || process.argv.length !== 3 || process.argv[2] !== '--one-test-reply' || process.stdin.isTTY) throw new Error();
    const replica = await isolatedRegistry(t);
    const { prepare, listen, runInbox } = require('../tests/metaRoundTrip');
    stage = 'private test configuration';
    const { replyInInbox } = require('../../frontend/.vite/connect/metaLiveInbox.cjs');
    if (typeof replyInInbox !== 'function') throw new Error();
    const config = await readInput(signal);
    signal.throwIfAborted();
    stage = 'test sender verification';
    const session = await prepare(replica, config);
    delete config.token;
    stage = 'test webhook and private inbox listeners';
    const privateOrigin = await listen(session.management, 0, t);
    await listen(session.webhook, config.webhookPort, t);
    await delay(1100, undefined, { signal });
    console.log('Ready for the isolated HTTPS callback at /api/studio-connect/webhook.');
    const result = await runInbox(session, config.recipient, (path, init) => {
      signal.throwIfAborted();
      if (path.endsWith('/send')) stage = 'single submission or delivery receipt';
      return fetch(privateOrigin + path, { ...init, redirect: 'error', signal: AbortSignal.any([signal, init.signal]) });
    }, { signal, replyInInbox, announce(prompt) {
      stage = 'signed test inbound';
      console.log('From the approved recipient, send the following exact test phrase to the test sender.');
      console.log(prompt);
    } });
    stage = 'database readback';
    await replica.registry.check();
    const { Message } = require('../models/MetaInbox').metaInboxModels(replica.mongoose);
    const tenant = replica.mongoose.connection.getClient().db(session.studio.databaseName);
    const collection = tenant.collection(Message.collection.name);
    const filter = { threadId: result.threadId };
    if (await collection.countDocuments(filter) !== 2 ||
        await collection.countDocuments({ ...filter, direction: 'in', status: 'received', text: session.prompt }) !== 1 ||
        await collection.countDocuments({ ...filter, _id: result.messageId, direction: 'out',
          status: { $in: ['delivered', 'read'] } }) !== 1 ||
        await replica.mongoose.connection.db.collection(Message.collection.name).countDocuments() !== 0) throw new Error();
    console.log('PASS — StudioXOS received one signed test message and verified delivery of one matching reply in disposable MongoDB.');
  } catch (error) {
    // Map only known internal codes to labels. Never echo provider text or URLs.
    if (stage === 'test sender verification' &&
        ['META_REVOKED', 'META_OWNERSHIP', 'META_CONFIGURATION', 'META_RESTRICTED',
          'META_INELIGIBLE', 'META_THROTTLED', 'META_UNAVAILABLE'].includes(error?.code)) {
      console.error('QA sender check ' + error.code);
    }
    console.error('INCOMPLETE — ' + stage + '. Check Meta for any accepted message before a new run. No automatic retry.');
    process.exitCode = 1;
  } finally {
    for (const close of cleanups) {
      try { await close(); } catch { process.exitCode = 1; console.error('Check isolated test resource cleanup.'); }
    }
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

if (require.main === module) run().catch(() => { process.exitCode = 1; });
