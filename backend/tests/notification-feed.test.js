const test = require('node:test');
const assert = require('node:assert/strict');
const { Types: { ObjectId } } = require('mongoose');
const { startRegistry } = require('./platformRegistry');
const { workspaceDatabase, runInWorkspace } = require('../saas/tenantContext');

test('the projected activity feed isolates studio, visibility and read status for each member', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'requires a local mongod executable',
}, async t => {
  await startRegistry(t);
  require('../saas/tenantModels').installTenantModels();
  const Notification = require('../models/Notification');
  const router = require('../routes/notificationRoutes');
  const [first, second] = [new ObjectId(), new ObjectId()].map(_id =>
    ({ _id, databaseName: workspaceDatabase(_id), planId: 'scale' }));
  const reader = new ObjectId(), colleague = new ObjectId();
  const list = (workspace, member, path = '/') => runInWorkspace(workspace, async () => {
    const route = router.stack.find(layer => layer.route?.path === path && layer.route.methods.get).route;
    const request = { saas: workspace && { workspace }, user: { id: String(member) } };
    let items;
    await route.stack[0].handle(request, { json(rows) { items = JSON.parse(JSON.stringify(rows)); } });
    return items;
  });
  const when = new Date();
  await runInWorkspace(first, () => Notification.collection.insertMany([
    { title: 'Shared', readBy: [reader], eventKey: 'private', type: 'Task', createdAt: when },
    { title: 'Hidden', hiddenBy: [reader], createdAt: new Date(+when - 1) },
    { title: 'Earlier', isRead: true, createdAt: new Date(+when - 2) },
  ]));
  await runInWorkspace(second, () => Notification.collection.insertOne({ title: 'Other studio' }));
  await Notification.collection.insertOne({ title: 'Personal', isRead: true });
  for (const path of ['/', '/history']) {
    const mine = await list(first, reader, path);
    const theirs = await list(first, colleague, path);
    assert.deepEqual(mine.map(n => [n.title, n.isRead, n.type]), [['Shared', true, 'Task'], ['Earlier', false, 'System']]);
    assert.equal(mine[0].createdAt, when.toISOString());
    assert.deepEqual(theirs.map(n => [n.title, n.isRead]), [['Shared', false], ['Hidden', false], ['Earlier', false]]);
    assert.doesNotMatch(JSON.stringify([mine, theirs]), /readBy|hiddenBy|eventKey|private/);
    assert.deepEqual((await list(second, reader, path)).map(n => n.title), ['Other studio']);
  }
  assert.deepEqual((await list(null, reader)).map(n => [n.title, n.isRead]), [['Personal', true]]);
});
