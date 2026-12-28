const test = require('node:test');
const assert = require('node:assert/strict');
const { runInWorkspace, workspaceDatabase, currentWorkspace } = require('../saas/tenantContext');
const workspaceId = '0123456789abcdef01234567';
const workspace = { _id: workspaceId, databaseName: workspaceDatabase(workspaceId) };

test('first booking excludes unscoped, partial-access, existing and uncertain records', async t => {
  const handler = require('../routes/dashboardRoutes').stack.find(layer => layer.route?.path === '/studio-overview').route.stack[0].handle;
  const owner = { query: { timezone: 'UTC', nextActions: '1', firstBooking: '1' }, workspaceRole: 'owner', user: { role: 'admin', studioOwner: true } };
  let populated = '', checks = 0;
  for (const name of ['Lead', 'Task', 'Event', 'Invoice']) {
    const model = require('../models/' + name);
    t.mock.method(model, 'find', () => ({
      sort() { return this; }, limit() { return this; }, select() { return this; }, populate() { return this; },
      lean: async () => name === 'Lead' && populated === 'Lead' ? [{ _id: 'lead', status: 'Archived' }] : [],
    }));
    t.mock.method(model, 'aggregate', async () => []);
  }
  for (const name of ['Task', 'Event', 'DriveGallery', 'Photographer']) {
    t.mock.method(require('../models/' + name), 'countDocuments', async () => Number(name === populated && name === 'Task'));
  }
  const models = ['StudioContact', 'StudioProject', 'Quotation', 'Invoice', 'Finance', 'Event', 'Gallery', 'Photographer'];
  for (const name of models) {
    t.mock.method(require('../models/' + name), 'exists', () => ({
      async maxTimeMS() {
        checks++;
        assert.equal(currentWorkspace().databaseName, workspace.databaseName);
        if (populated === 'unavailable') throw new Error('timeout');
        return populated === name ? { _id: 'sample' } : null;
      },
    }));
  }
  async function read(request, scope = workspace) {
    let result;
    await runInWorkspace(scope, () => handler(request, { json(value) { result = value; } }));
    assert.ok(result.summary);
    return result.emptyBookingWorkspace;
  }
  assert.equal(await read(owner, null), undefined);
  assert.equal(await read({ ...owner, workspaceRole: 'admin' }), undefined);
  assert.equal(await read({ ...owner, user: { role: 'admin', moduleAccess: ['overview'] } }), undefined);
  assert.equal(await read({ ...owner, query: { timezone: 'UTC', nextActions: '1' } }), undefined);
  for (populated of ['Lead', 'Task']) assert.equal(await read(owner), undefined);
  assert.equal(checks, 0);
  populated = '';
  assert.equal(await read(owner), true);
  for (populated of [...models, 'unavailable']) assert.equal(await read(owner), undefined, populated);
});
