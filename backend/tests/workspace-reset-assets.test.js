const test = require('node:test');
const assert = require('node:assert/strict');
const { runInWorkspace } = require('../saas/tenantContext');
const { inventoryResetAssets, deleteResetAsset } = require('../saas/workspaceResetAssets');

const workspaceId = 'a'.repeat(24);
const otherWorkspaceId = 'b'.repeat(24);
const prefix = 'studio-x-os/workspaces/' + workspaceId + '/';
const env = Object.freeze({
  CLOUDINARY_CLOUD_NAME: 'reset-test-cloud',
  CLOUDINARY_API_KEY: 'test-only-key',
  CLOUDINARY_API_SECRET: 'test-only-secret-not-a-credential',
});
const notFound = () => Object.assign(new Error('test missing asset'), { http_code: 404 });
const providerAsset = (values = {}) => ({
  asset_id: '1'.repeat(32), public_id: prefix + 'document-covers/one',
  resource_type: 'image', type: 'upload',
  context: { custom: { studio_workspace_id: workspaceId } }, ...values,
});
const descriptor = (values = {}) => ({
  version: 1, provider: 'cloudinary', workspaceId, cloudName: env.CLOUDINARY_CLOUD_NAME,
  assetId: '1'.repeat(32), publicId: prefix + 'document-covers/one',
  resourceType: 'image', deliveryType: 'upload', ...values,
});

function cursor(rows) {
  return {
    async toArray() { return rows; },
    async forEach(visit) { for (const row of rows) await visit(row); },
    project() { return this; }, limit() { return this; }, batchSize() { return this; }, sort() { return this; },
    async *[Symbol.asyncIterator]() { yield* rows; },
  };
}

function database(records = {}, databaseName = 'studio_' + workspaceId) {
  const reads = [];
  return {
    databaseName, reads,
    listCollections() { return cursor(Object.keys(records).map(name => ({ name }))); },
    collection(name) {
      return {
        find(filter, options) { reads.push({ name, filter, options }); return cursor(records[name] || []); },
        async countDocuments() { return (records[name] || []).length; },
      };
    },
  };
}

function provider({ pages = {}, assets = [providerAsset()], failList, failRead, failDelete, keepAfterDelete = false } = {}) {
  const stored = new Map(assets.map(row => [row.asset_id, structuredClone(row)]));
  const calls = { list: [], reads: [], deletes: [] };
  return {
    calls, stored,
    config() {},
    api: {
      async resources(options) {
        calls.list.push(options);
        if (failList) throw failList;
        return pages[options.resource_type + ':' + (options.next_cursor || '')] || { resources: [] };
      },
      async resource_by_asset_id(id, options) {
        calls.reads.push({ id, options });
        if (failRead) throw failRead;
        if (!stored.has(id)) throw notFound();
        return structuredClone(stored.get(id));
      },
      async delete_resources_by_asset_ids(ids, options) {
        calls.deletes.push({ ids, options });
        if (failDelete) throw failDelete;
        if (!keepAfterDelete) for (const id of ids) stored.delete(id);
        return { deleted: Object.fromEntries(ids.map(id => [id, 'deleted'])) };
      },
    },
  };
}

function inventory(records = {}, settings = {}) {
  const db = settings.database || database(records);
  const client = settings.client || provider();
  return { db, client, run: (id = workspaceId) => inventoryResetAssets({ database: db, workspaceId: id }, { client, env: settings.env || env }) };
}

test('inventory rejects invalid workspace identity or a different database before provider enumeration', async () => {
  for (const [id, name] of [
    ['not-an-id', 'studio_' + workspaceId],
    [workspaceId, 'teamalpha'],
    [workspaceId, 'studio_' + otherWorkspaceId],
  ]) {
    const { run, client, db } = inventory({}, { database: database({}, name) });
    await assert.rejects(run(id));
    assert.equal(client.calls.list.length, 0);
    assert.equal(db.reads.length, 0);
  }
});

test('inventory cannot run under another tenant context', async () => {
  const { run, client } = inventory();
  await assert.rejects(runInWorkspace({ _id: otherWorkspaceId, databaseName: 'studio_' + otherWorkspaceId }, run));
  assert.equal(client.calls.list.length, 0);
});

test('namespace inventory paginates, includes orphaned media, and deduplicates stable asset IDs', async () => {
  const first = providerAsset();
  const second = providerAsset({ asset_id: '2'.repeat(32), public_id: prefix + 'document-covers/two' });
  const video = providerAsset({ asset_id: '3'.repeat(32), public_id: prefix + 'abandoned/video', resource_type: 'video' });
  const client = provider({ pages: {
    'image:': { resources: [first], next_cursor: 'page-two' },
    'image:page-two': { resources: [first, second] },
    'video:': { resources: [video] },
  } });
  const result = await inventoryResetAssets({ database: database(), workspaceId }, { client, env });
  assert.equal(result.assets.length, 3);
  assert.deepEqual(new Set(result.assets.map(row => row.assetId)), new Set([first.asset_id, second.asset_id, video.asset_id]));
  assert.equal(result.coverage.cloudinary, 'complete');
  assert.ok(client.calls.list.some(call => call.resource_type === 'raw'));
  for (const call of client.calls.list) {
    assert.equal(call.prefix, prefix);
    assert.equal(call.type, 'upload');
  }
  assert.ok(result.assets.every(row => row.workspaceId === workspaceId && row.provider === 'cloudinary' && row.cloudName === env.CLOUDINARY_CLOUD_NAME));
  assert.equal(JSON.stringify(result).includes(env.CLOUDINARY_API_SECRET), false);
});

test('provider pagination loops and malformed pages never yield a partial successful inventory', async () => {
  for (const pages of [
    { 'image:': { resources: [providerAsset()], next_cursor: 'repeat' }, 'image:repeat': { resources: [], next_cursor: 'repeat' } },
    { 'image:': { resources: 'not-an-array' } },
  ]) {
    const client = provider({ pages });
    await assert.rejects(inventoryResetAssets({ database: database(), workspaceId }, { client, env }));
  }
});

test('conflicting records for the same immutable asset ID cannot silently replace the journal descriptor', async () => {
  const client = provider({ pages: { 'image:': { resources: [
    providerAsset(), providerAsset({ public_id: prefix + 'document-covers/different-object-name' }),
  ] } } });
  await assert.rejects(inventoryResetAssets({ database: database(), workspaceId }, { client, env }));
  assert.equal(client.calls.deletes.length, 0);
});

test('foreign, traversing, or malformed resource descriptors fail closed', async () => {
  for (const row of [
    providerAsset({ public_id: 'studio-x-os/workspaces/' + otherWorkspaceId + '/document-covers/one' }),
    providerAsset({ public_id: prefix + '../shared' }),
    providerAsset({ public_id: prefix + 'document-covers/%2e%2e/shared' }),
    providerAsset({ asset_id: '' }),
    providerAsset({ resource_type: 'unknown' }),
    providerAsset({ type: 'authenticated' }),
    providerAsset({ context: { custom: { studio_workspace_id: otherWorkspaceId } } }),
  ]) {
    const client = provider({ pages: { 'image:': { resources: [row] } } });
    await assert.rejects(inventoryResetAssets({ database: database(), workspaceId }, { client, env }));
    assert.equal(client.calls.deletes.length, 0);
  }
});

test('provider failures retain generic retryable errors without private diagnostics', async () => {
  const diagnostic = 'test-only-provider-diagnostic-with-secret';
  const client = provider({ failList: new Error(diagnostic) });
  await assert.rejects(inventoryResetAssets({ database: database(), workspaceId }, { client, env }), error => {
    assert.equal(error.message.includes(diagnostic), false);
    return true;
  });
});

test('shared legacy hosted URLs and local files report coverage gaps and never authorize deletion', async () => {
  const privateText = 'test-only-private-client-note';
  const records = {
    quotations: [{ design: { coverImage: 'https://res.cloudinary.com/reset-test-cloud/image/upload/v123/teamalpha/document-covers/legacy.jpg' }, notes: privateText }],
    galleries: [{ url: 'https://res.cloudinary.com/reset-test-cloud/image/upload/team-alpha-gallery/legacy.jpg' }],
    messages: [{ attachments: [{ url: '/uploads/chats/legacy.jpg' }] }],
    assetrecords: [{ storageLocation: 'NAS/private-originals', backupLocation: 'https://drive.google.com/private-file' }],
  };
  const { run, client } = inventory(records);
  const result = await run();
  assert.deepEqual(result.assets, []);
  assert.ok(result.warnings.length > 0);
  assert.equal(JSON.stringify(result).includes(privateText), false);
  assert.equal(JSON.stringify(result).includes('drive.google.com'), false);
  assert.equal(client.calls.deletes.length, 0);
});

test('missing provider setup is explicit and makes no provider requests', async () => {
  const client = provider();
  const result = await inventoryResetAssets({ database: database(), workspaceId }, { client, env: {} });
  assert.deepEqual(result.assets, []);
  assert.equal(result.coverage.cloudinary, 'unconfigured');
  assert.ok(result.warnings.length > 0);
  assert.equal(client.calls.list.length, 0);
});

test('known tenant-owned hosted references require provider inventory even when configuration is missing', async () => {
  const client = provider();
  const db = database({ quotations: [{ design: {
    coverImage: 'https://res.cloudinary.com/reset-test-cloud/image/upload/v123/' + prefix + 'document-covers/one.jpg',
  } }] });
  await assert.rejects(inventoryResetAssets({ database: db, workspaceId }, { client, env: {} }));
  assert.equal(client.calls.list.length, 0);
  assert.equal(client.calls.deletes.length, 0);
});

test('database inventory failures remain generic and do not expose database diagnostics', async () => {
  const diagnostic = 'test-only-private-database-diagnostic';
  const db = database();
  db.collection = () => ({ find() { throw new Error(diagnostic); } });
  const client = provider();
  await assert.rejects(inventoryResetAssets({ database: db, workspaceId }, { client, env }), error => !error.message.includes(diagnostic));
  assert.equal(client.calls.list.length, 0);
});

test('cleanup deletes exactly one verified immutable asset and confirms its disappearance', async () => {
  const client = provider();
  const result = await deleteResetAsset(workspaceId, descriptor(), { client, env });
  assert.deepEqual(result, { deleted: true, alreadyAbsent: false });
  assert.equal(client.calls.reads.length, 2);
  assert.deepEqual(client.calls.deletes[0].ids, [descriptor().assetId]);
  assert.equal(client.calls.deletes[0].options.invalidate, true);
  assert.equal(client.stored.size, 0);
});

test('already absent assets are idempotent successes without another delete', async () => {
  const client = provider({ assets: [] });
  assert.deepEqual(await deleteResetAsset(workspaceId, descriptor(), { client, env }), { deleted: true, alreadyAbsent: true });
  assert.equal(client.calls.deletes.length, 0);
});

test('cleanup rejects cross-workspace, cloud, namespace, and descriptor type before provider mutation', async () => {
  for (const row of [
    descriptor({ workspaceId: otherWorkspaceId }), descriptor({ cloudName: 'a-different-cloud' }),
    descriptor({ publicId: 'teamalpha/document-covers/shared' }), descriptor({ publicId: prefix + '../other' }),
    descriptor({ assetId: '' }), descriptor({ resourceType: 'unknown' }),
    descriptor({ deliveryType: 'private' }), descriptor({ provider: 'google-drive' }), descriptor({ version: 99 }),
  ]) {
    const client = provider();
    await assert.rejects(deleteResetAsset(workspaceId, row, { client, env }));
    assert.equal(client.calls.deletes.length, 0);
  }
});

test('cleanup cannot run in another workspace context even with an otherwise valid descriptor', async () => {
  const client = provider();
  await assert.rejects(runInWorkspace({ _id: otherWorkspaceId, databaseName: 'studio_' + otherWorkspaceId },
    () => deleteResetAsset(workspaceId, descriptor(), { client, env })));
  assert.equal(client.calls.reads.length, 0);
  assert.equal(client.calls.deletes.length, 0);
});

test('cleanup refuses to follow a resource renamed or rebound since inventory', async () => {
  for (const asset of [
    providerAsset({ public_id: 'studio-x-os/workspaces/' + otherWorkspaceId + '/document-covers/moved' }),
    providerAsset({ public_id: prefix + 'document-covers/renamed' }),
    providerAsset({ context: { custom: { studio_workspace_id: otherWorkspaceId } } }),
  ]) {
    const client = provider({ assets: [asset] });
    await assert.rejects(deleteResetAsset(workspaceId, descriptor(), { client, env }));
    assert.equal(client.calls.deletes.length, 0);
  }
});

test('a provider delete response alone cannot mark a still-existing object complete', async () => {
  const client = provider({ keepAfterDelete: true });
  await assert.rejects(deleteResetAsset(workspaceId, descriptor(), { client, env }));
  assert.equal(client.calls.deletes.length, 1);
  assert.equal(client.stored.size, 1);
});

test('provider read or delete failures keep cleanup retryable and do not leak diagnostics', async () => {
  const diagnostic = 'test-only-private-provider-failure';
  for (const options of [{ failRead: new Error(diagnostic) }, { failDelete: new Error(diagnostic) }]) {
    const client = provider(options);
    await assert.rejects(deleteResetAsset(workspaceId, descriptor(), { client, env }), error => !error.message.includes(diagnostic));
  }
});
