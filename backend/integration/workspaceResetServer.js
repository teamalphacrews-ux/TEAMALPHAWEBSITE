// Test-only HTTP fixture. No environment file, external provider or supplied URI is loaded.
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');
const port = Number(process.argv[2]), nonce = process.argv[3];
assert.ok(process.send && process.env.NODE_ENV === 'test');
assert.ok(Number.isInteger(port) && port > 1024 && port <= 65535);
assert.match(nonce || '', /^[a-f0-9]{16}$/);
for (const name of ['MONGO_URI', 'MONGODB_URI', 'MONGO_URL', 'DATABASE_URL']) assert.equal(process.env[name], undefined);
const gate = require('../services/studioArchiveGate');
gate.installWriteFence(mongoose);
require('../saas/tenantModels').installTenantModels(mongoose);
const assets = require('../saas/workspaceResetAssets');
const state = { inventoryCalls: 0, deleteCalls: 0, deletedAssets: [], failures: 0 };
assets.inventoryResetAssets = async ({ workspaceId }) => {
  assert.match(workspaceId, /^[a-f0-9]{24}$/);
  state.inventoryCalls++;
  return { assets: [{ publicId: 'sandbox/reset-' + workspaceId + '-' + nonce }], untrackedHostedAssets: 0 };
};
assets.deleteResetAsset = async (workspaceId, asset) => {
  assert.match(workspaceId, /^[a-f0-9]{24}$/);
  assert.equal(asset.publicId, 'sandbox/reset-' + workspaceId + '-' + nonce);
  state.deleteCalls++;
  if (state.failures > 0) { state.failures--; throw new Error('Synthetic local asset cleanup failure'); }
  state.deletedAssets.push({ workspaceId, descriptor: asset });
  return { result: 'ok' };
};
const app = express();
app.use(express.json());
app.use('/api', require('../saas/access').createWorkspaceMiddleware());
app.use('/api', gate.middleware());
app.use('/api/saas', require('../saas/routes'));
app.use('/api/leads', require('../routes/leadroutes'));
app.use('/api/studio', require('../routes/studioPreferencesRoutes'));
app.use('/api/studio', require('../routes/studioRoutes'));
process.on('message', message => {
  if (message?.command === 'fail-cleanup') state.failures = message.count;
  if (message?.id) process.send({ reply: message.id, state });
});
mongoose.connect('mongodb://127.0.0.1:' + port + '/reset_registry_' + nonce + '?replicaSet=studioReset_' + nonce, {
  serverSelectionTimeoutMS: 10000,
}).then(() => {
  const server = app.listen(0, '127.0.0.1', () => process.send({ ready: server.address().port }));
  process.on('disconnect', async () => {
    server.closeAllConnections();
    server.close();
    await mongoose.disconnect();
    process.exit(0);
  });
}).catch(error => { console.error(error); process.exit(1); });
