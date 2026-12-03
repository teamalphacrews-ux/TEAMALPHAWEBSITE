const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { runInWorkspace, workspaceDatabase } = require('../saas/tenantContext');

mongoose.set('autoCreate', false);
mongoose.set('autoIndex', false);
require('../saas/tenantModels').installTenantModels(mongoose);
const Task = require('../models/Task');
require('../models/StudioContact');
require('../models/Photographer');
const router = require('../routes/taskRoutes');
const handler = router.stack.find(layer => layer.route?.path === '/' && layer.route.methods.get).route.stack.at(-1).handle;

test('task directory reads names only for linked, active contacts in the requested workspace when authorized and opted in', async t => {
  const id = () => new mongoose.Types.ObjectId();
  const workspaceId = String(id());
  const workspace = { _id: workspaceId, databaseName: workspaceDatabase(workspaceId) };
  const contactIds = [id(), id()];
  const leads = contactIds.map(contactId => ({ _id: id(), name: 'Booking alias', contactId }));
  const tasks = leads.map(lead => ({ _id: id(), title: 'Deliver photos', lead: lead._id }));
  const cursor = rows => ({ toArray: async () => rows.map(row => ({ ...row })) });

  await runInWorkspace(workspace, async () => {
    const { models } = Task.find().model.db;
    t.mock.method(models.Task.collection, 'find', () => cursor(tasks));
    t.mock.method(models.Lead.collection, 'find', () => cursor(leads));
    const lookup = t.mock.method(models.StudioContact.collection, 'find', function (where, options) {
      assert.equal(this.conn.name, workspace.databaseName);
      assert.deepEqual(where._id.$in.map(String).sort(), contactIds.map(String).sort());
      assert.deepEqual(where.archived, { $ne: true });
      assert.deepEqual(options.projection, { firstName: 1, lastName: 1 });
      return cursor([{ _id: contactIds[0], firstName: 'Mira', lastName: 'Shah' }]);
    });

    async function list(query, moduleAccess) {
      const res = { status(code) { this.code = code; return this; }, json(rows) { this.body = JSON.parse(JSON.stringify(rows)); } };
      await handler({ query, user: { role: 'admin', moduleAccess } }, res);
      assert.equal(res.code ?? 200, 200);
      return res.body.map(task => task.lead.contactId);
    }
    const permitted = ['production', 'contacts'];
    const original = contactIds.map(String);
    assert.deepEqual(await list({}, permitted), original);
    assert.deepEqual(await list({ clientNames: '0' }, permitted), original);
    assert.deepEqual(await list({ clientNames: '1' }, ['production']), original);
    assert.equal(lookup.mock.callCount(), 0);
    assert.deepEqual(await list({ clientNames: '1' }, permitted), [
      { _id: original[0], firstName: 'Mira', lastName: 'Shah' },
      original[1],
    ]);
    assert.equal(lookup.mock.callCount(), 1);
  });
});
