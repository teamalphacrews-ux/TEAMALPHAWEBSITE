const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { runInWorkspace } = require('../saas/tenantContext');
const router = require('../routes/documentCoverRoutes');
const workspaceId = 'a'.repeat(24);
const workspace = { _id: workspaceId, databaseName: 'studio_' + workspaceId };
const prefix = 'studio-x-os/workspaces/' + workspaceId + '/document-covers/';
const env = { CLOUDINARY_CLOUD_NAME: 'ownership-test', CLOUDINARY_API_KEY: 'test-only-key', CLOUDINARY_API_SECRET: 'test-only-secret' };
const png = Buffer.alloc(33);
Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png);
png.write('IHDR', 12, 'ascii'); png.writeUInt32BE(100, 16); png.writeUInt32BE(100, 20);
const file = { mimetype: 'image/png', buffer: png };
const resultFor = options => ({ secure_url: 'https://res.cloudinary.com/ownership-test/image/upload/' + options.public_id + '.png',
  public_id: options.public_id, asset_id: '1'.repeat(32), resource_type: 'image', type: 'upload',
  context: { custom: options.context }, width: 100, height: 100 });
function database(log, result = { acknowledged: true, upsertedCount: 1, matchedCount: 0 }) {
  return { databaseName: workspace.databaseName, collection(name) {
    assert.equal(name, 'workspaceuploadstores');
    return { async updateOne(filter, update, options) { log.push({ kind: 'marker', filter, update, options }); return result; } };
  } };
}
function provider(log, change = value => value) {
  return { config() {}, uploader: { upload_stream(options, done) {
    log.push({ kind: 'upload', options });
    return { end() { done(null, change(resultFor(options))); } };
  } } };
}

test('tenant covers record an acknowledged store before uploading with a fully qualified immutable namespace', async () => {
  const log = [];
  const response = await runInWorkspace(workspace, () => router.uploadCover(file, { env, client: provider(log), database: database(log) }));
  assert.deepEqual(log.map(row => row.kind), ['marker', 'upload']);
  assert.equal(log[0].update.$setOnInsert.workspaceId, workspaceId);
  assert.equal(log[0].update.$setOnInsert.cloudName, env.CLOUDINARY_CLOUD_NAME);
  assert.equal(log[0].options.upsert, true);
  const options = log[1].options;
  assert.equal(options.folder, undefined, 'Explicit tenant public ID must not be prefixed twice in static folder mode');
  assert.ok(options.public_id.startsWith(prefix));
  assert.match(options.public_id.slice(prefix.length), /^[a-f0-9-]{36}$/);
  assert.deepEqual(options.context, { studio_workspace_id: workspaceId });
  assert.equal(options.overwrite, false);
  assert.equal(response.publicId, options.public_id);
});

test('unacknowledged ownership markers prevent any provider upload', async () => {
  const log = [];
  await assert.rejects(runInWorkspace(workspace, () => router.uploadCover(file,
    { env, client: provider(log), database: database(log, { acknowledged: false }) })), { status: 503 });
  assert.deepEqual(log.map(row => row.kind), ['marker']);
});

test('tenant covers reject a provider result in shared, traversing, or another workspace ownership', async () => {
  for (const change of [
    result => ({ ...result, public_id: 'teamalpha/document-covers/shared' }),
    result => ({ ...result, public_id: prefix + '../shared' }),
    result => ({ ...result, asset_id: '' }),
    result => ({ ...result, context: { custom: { studio_workspace_id: 'b'.repeat(24) } } }),
  ]) {
    const log = [];
    await assert.rejects(runInWorkspace(workspace, () => router.uploadCover(file,
      { env, client: provider(log, change), database: database(log) })), { status: 502 });
  }
});

test('a disconnected tenant request retains its upload lease until the provider callback finishes', async t => {
  require('./sessionFixture')(t);
  const jwt = require('jsonwebtoken'), mongoose = require('mongoose');
  const cloudinary = require('cloudinary').v2;
  const User = require('../models/User'), gate = require('../services/studioArchiveGate');
  const ownerId = 'c'.repeat(24);
  const testEnv = { ...env, JWT_SECRET: 'cover-lease-test-only-secret' };
  const previous = Object.fromEntries(Object.keys(testEnv).map(key => [key, process.env[key]]));
  Object.assign(process.env, testEnv);
  t.after(() => { for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  } });
  t.mock.method(User, 'findById', () => ({ select: async () => ({ _id: ownerId, role: 'admin', studioOwner: true }) }));
  const log = [];
  t.mock.method(mongoose.connection, 'getClient', () => ({ db(name) { assert.equal(name, workspace.databaseName); return database(log); } }));
  let released = false, complete, providerComplete, providerOptions;
  const releasedPromise = new Promise(resolve => { complete = resolve; });
  t.mock.method(gate, 'withShared', async work => {
    try { return await work(); } finally { released = true; complete(); }
  });
  t.mock.method(cloudinary, 'config', () => {});
  let started;
  const startedPromise = new Promise(resolve => { started = resolve; });
  t.mock.method(cloudinary.uploader, 'upload_stream', (options, done) => {
    providerOptions = options;
    return { end() { providerComplete = () => done(null, resultFor(options)); started(); } };
  });
  const boundary = 'ownership-cover-test';
  const body = Buffer.concat([Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="image"; filename="cover.png"\r\nContent-Type: image/png\r\n\r\n'), png, Buffer.from('\r\n--' + boundary + '--\r\n')]);
  const token = jwt.sign({ user: { id: ownerId, role: 'admin' } }, testEnv.JWT_SECRET);
  const request = Object.assign(Readable.from([body]), { method: 'POST', url: '/document-covers',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'multipart/form-data; boundary=' + boundary, 'content-length': String(body.length) }, header() {} });
  const response = Object.assign(new EventEmitter(), { destroyed: false, headersSent: false,
    status() { return this; }, json() { assert.fail('A closed response must not be written'); } });
  await runInWorkspace(workspace, async () => {
    router.handle(request, response, error => { if (error) throw error; });
    await startedPromise;
    assert.equal(released, false);
    request.aborted = true; response.destroyed = true; response.emit('close');
    assert.equal(released, false);
    assert.ok(providerOptions.public_id.startsWith(prefix));
    providerComplete();
    await releasedPromise;
    assert.equal(released, true);
    assert.equal(log.filter(row => row.kind === 'marker').length, 1);
  });
});
