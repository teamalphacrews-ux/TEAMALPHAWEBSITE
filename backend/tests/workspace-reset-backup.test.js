const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { createHash } = require('node:crypto');
const { runInWorkspace } = require('../saas/tenantContext');
const gate = require('../services/studioArchiveGate');
const { withResetBackup, MAX_EXPORT_BYTES } = require('../saas/workspaceResetBackup');
const { stageBackup } = require('../saas/workspaceResetBackupFile');

const id = 'a'.repeat(24);
const workspace = { _id: id, name: 'Sample studio', databaseName: 'studio_' + id, resetRevision: 3 };
const run = (options, send) => runInWorkspace(workspace, () => withResetBackup(options, send));

function fixture(t, { rows = () => [], attempts = 1, commit, checkLease } = {}) {
  const state = { attempt: 0, opened: 0, closed: 0, ended: false };
  const session = {
    async withTransaction(work) {
      for (let i = 0; i < attempts; i++) {
        state.attempt++;
        await work();
      }
      await commit?.();
    },
    async endSession() { state.ended = true; },
  };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(gate, 'withShared', async (work, options) => {
    assert.deepEqual(options, { deferEffects: true });
    checkLease?.(state);
    return work();
  });
  t.mock.method(mongoose.Query.prototype, 'cursor', function (options) {
    assert.equal(this.getOptions().session, session);
    assert.ok(options.batchSize > 0 && options.batchSize <= 100);
    const name = this.model.modelName;
    assert.ok(!['User', 'AdminSession', 'StudioArchive', 'SaaSAccount', 'TeamChannel', 'TeamPost', 'TeamRead'].includes(name));
    state.opened++;
    return {
      async *[Symbol.asyncIterator]() { if (name === 'StudioContact') yield* rows(state.attempt); },
      async close() { state.closed++; },
    };
  });
  return state;
}

test('backup cannot run outside the commercial studio context', async () => {
  await assert.rejects(withResetBackup({}, assert.fail), { status: 403 });
});

test('estimates omit business data, use UTF-8 bytes and match the version 1 download', async t => {
  const state = fixture(t, { rows: () => [{ label: 'Sample ₹', password: 'hidden', link: 'https://example.test/path?token=hidden' }] });
  const estimate = await run({ estimate: true }, (summary, file) => {
    assert.equal(file, undefined);
    assert.equal(summary.records, 1);
    assert.equal(summary.counts.StudioContact, 1);
    assert.equal(summary.downloadable, true);
    assert.equal(summary.restorable, false);
    assert.equal(summary.maxBytes, MAX_EXPORT_BYTES);
    assert.equal(summary.revision, 3);
    assert.equal(summary.workspaceId, id);
    assert.doesNotMatch(JSON.stringify(summary), /Sample|hidden/);
    return summary;
  });
  await run({}, async (summary, file) => {
    assert.deepEqual(summary, estimate);
    const raw = Buffer.concat(await Array.fromAsync(file.read()));
    assert.equal(raw.length, estimate.bytes);
    assert.equal(createHash('sha256').update(raw).digest('hex'), file.sha256);
    const copy = JSON.parse(raw);
    assert.equal(copy.version, 1);
    assert.deepEqual(copy.collections.StudioContact, [{ label: 'Sample ₹', link: 'https://example.test/path' }]);
    assert.deepEqual(copy.collections.Invoice, []);
    assert.ok(summary.exclusions.includes('Internal team chat'));
    assert.equal(copy.workspace.id, id);
  });
  assert.equal(state.opened, state.closed);
});

test('transaction retries discard the first attempt and publish one committed file only', async t => {
  const state = fixture(t, { rows: attempt => [{ attempt }], attempts: 2 });
  let sent = 0;
  await run({}, async (summary, file) => {
    sent++;
    assert.equal(state.ended, true);
    assert.equal(summary.records, 1);
    const copy = JSON.parse(Buffer.concat(await Array.fromAsync(file.read())));
    assert.deepEqual(copy.collections.StudioContact, [{ attempt: 2 }]);
  });
  assert.equal(sent, 1);
  assert.equal(state.opened, state.closed);
});

test('commit failures never start the response and release the studio slot', async t => {
  let failed = false;
  fixture(t, { commit: () => { if (!failed) { failed = true; throw new Error('commit failed'); } } });
  await assert.rejects(run({}, assert.fail), /commit failed/);
  await run({ estimate: true }, summary => assert.equal(summary.records, 0));
});

test('an expired studio lease blocks release of an already prepared file', async t => {
  fixture(t, { checkLease: state => {
    if (state.ended) throw Object.assign(new Error('lease expired'), { status: 409 });
  } });
  await assert.rejects(run({}, assert.fail), { status: 409 });
});

test('a cancelled copy closes its cursor, and a second copy cannot overlap it', async t => {
  const controller = new AbortController();
  const state = fixture(t, {
    async *rows() {
      yield { name: 'x'.repeat(66000) };
      await assert.rejects(run({}, assert.fail), { status: 429 });
      controller.abort();
      yield { name: 'cancelled' };
    },
  });
  await assert.rejects(run({ signal: controller.signal }, assert.fail), { name: 'AbortError' });
  assert.equal(state.opened, state.closed);
  assert.equal(state.ended, true);
});

test('a staged copy must match both the exact length and SHA-256 before transfer', async () => {
  const chunks = [Buffer.from('a'.repeat(65000)), Buffer.from('₹'.repeat(33000))];
  const file = await stageBackup(chunks);
  try {
    const content = Buffer.concat(chunks);
    await assert.rejects(file.verify(content.length - 1), /could not be verified/);
    await file.verify(content.length);
    assert.deepEqual(Buffer.concat(await Array.fromAsync(file.read())), content);
  } finally {
    await file.close();
  }
  await assert.rejects(Array.fromAsync(file.read()));
});

test('oversize estimates still report total bytes and downloads fail before any response', async t => {
  const row = { note: 'x'.repeat(1024 * 1024) };
  const rows = Array(128).fill(row);
  const state = fixture(t, { rows: () => rows });
  await run({ estimate: true }, summary => {
    assert.equal(summary.records, rows.length);
    assert.ok(summary.bytes > MAX_EXPORT_BYTES);
    assert.equal(summary.downloadable, false);
  });
  await assert.rejects(run({}, assert.fail), { status: 413, code: 'WORKSPACE_RESET_BACKUP_TOO_LARGE' });
  assert.equal(state.opened, state.closed);
});
