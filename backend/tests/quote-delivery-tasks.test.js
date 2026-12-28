const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const Quote = require('../models/Quotation');
const Lead = require('../models/Lead');
const Project = require('../models/StudioProject');
const Task = require('../models/Task');
const { reconcileQuoteDeliveryTasks } = require('../services/quoteDeliveryTasks');
const { runInWorkspace, workspaceDatabase } = require('../saas/tenantContext');

const replica = process.env.STUDIO_TEST_REPLICA_PORT;
const dbTest = { skip: !replica && 'Set STUDIO_TEST_REPLICA_PORT to a disposable local MongoDB replica set.' };
async function openFixture(t) {
  assert.match(replica, /^\d{1,5}$/);
  const name = 'audit_quote_delivery_' + randomUUID().replaceAll('-', '');
  await mongoose.connect('mongodb://127.0.0.1:' + replica + '/' + name, { serverSelectionTimeoutMS: 3000 });
  t.after(async () => {
    try { if (mongoose.connection.name === name) await mongoose.connection.dropDatabase(); }
    finally { await mongoose.disconnect(); }
  });
  await Promise.all([Quote, Lead, Project, Task].map(model => model.init()));
}

function quoted(fields) {
  return Quote.create({
    clientName: 'Sample client',
    email: 'sample@example.test',
    title: 'Sample wedding',
    status: 'Accepted',
    acceptedAt: new Date(),
    sharedAt: new Date(),
    autoCreateDeliveryTasks: true,
    softCopyDeliverables: ['Reels', 'Edited photos'],
    ...fields,
  });
}

test('read-only workspace reconciliation cannot change production records', async t => {
  t.mock.method(Quote, 'find', () => assert.fail('Read-only workspaces must be skipped before querying quotes'));
  const _id = '507f1f77bcf86cd799439022';
  const workspace = { _id, databaseName: workspaceDatabase(_id), state: 'active', subscriptionStatus: 'expired' };
  assert.deepEqual(await runInWorkspace(workspace, () => reconcileQuoteDeliveryTasks()), { quotesCreated: 0, tasksCreated: 0 });
});

test('only accepted opt-in quotes with finished production generate private soft copy tasks', dbTest, async t => {
  await openFixture(t);
  const lead = await Lead.create({ name: 'Sample client', email: 'sample@example.test', status: 'Converted' });
  const { _id } = await Task.create({ title: 'Edit photos', lead: lead._id, templateKey: 'quote-delivery:0' });
  const quote = await quoted({ lead: lead._id, softCopyDeliverables: ['Reels', ' reels ', 'Edited photos'] });
  await quoted({ lead: lead._id, autoCreateDeliveryTasks: false });
  await quoted({ lead: lead._id, status: 'Sent' });
  await quoted({ lead: lead._id, acceptedAt: undefined });
  await quoted({ lead: lead._id, sharedAt: undefined });
  await quoted({ lead: lead._id, softCopyDeliverables: [] });
  await quoted({ lead: lead._id, pendingProductionTemplate: { id: 'waiting' } });
  assert.deepEqual(await reconcileQuoteDeliveryTasks({ leadId: lead.id }), { quotesCreated: 0, tasksCreated: 0 });

  await Task.updateOne({ _id }, { $set: { status: 'completed' } });
  const outcomes = await Promise.all([reconcileQuoteDeliveryTasks(), reconcileQuoteDeliveryTasks()]);
  assert.equal(outcomes.reduce((count, result) => count + result.quotesCreated, 0), 1);
  assert.equal(outcomes.reduce((count, result) => count + result.tasksCreated, 0), 2);
  const tasks = await Task.find({ lead: lead._id, templateKey: /^quote-delivery:[a-f\d]{24}:/ }).sort('templateKey');
  assert.deepEqual(tasks.map(task => task.title), ['Deliver Reels', 'Deliver Edited photos']);
  for (const task of tasks) {
    assert.equal(task.clientVisible, false);
    assert.equal(task.status, 'pending');
    assert.equal(task.productionStage, 'Ready');
    assert.ok(task.createdAt instanceof Date);
  }
  assert.ok((await Quote.findById(quote.id)).deliveryTasksCreatedAt instanceof Date);
  assert.deepEqual((await Lead.findById(lead.id)).tasks.map(String).sort(), tasks.map(task => task.id).sort());

  // New accepted quotes for the same project ignore older pending delivery
  // tasks. A deliberately removed task for the first quote is not recreated.
  await Task.deleteOne({ _id: tasks[0]._id });
  await Lead.updateOne({ _id: lead._id }, { $pull: { tasks: tasks[0]._id } });
  await quoted({ lead: lead._id, softCopyDeliverables: ['Wedding film'] });
  assert.deepEqual(await reconcileQuoteDeliveryTasks({ leadId: lead.id }), { quotesCreated: 1, tasksCreated: 1 });
  const remaining = await Task.find({ templateKey: /^quote-delivery:[a-f\d]{24}:/ }).lean();
  assert.equal(remaining.length, 2);
  assert.equal(remaining.some(task => String(task._id) === tasks[0].id), false);
});

test('completed-project fallback requires an unambiguous active enquiry link', dbTest, async t => {
  await openFixture(t);
  const contactId = new mongoose.Types.ObjectId();
  const project = await Project.create({ name: 'Sample project', contactId, status: 'Booked' });
  const lead = await Lead.create({
    name: 'Sample client', email: 'sample@example.test', contactId, studioProjectId: project._id, status: 'Converted',
  });
  const unrelated = await Lead.create({ name: 'Another enquiry', email: 'other@example.test', status: 'Converted' });
  const fallback = await quoted({ studioProjectId: project._id, contactId });
  await quoted({ studioProjectId: project._id, lead: unrelated._id });
  await quoted({ studioProjectId: project._id, contactId: new mongoose.Types.ObjectId() });
  await quoted({ lead: unrelated._id });
  assert.deepEqual(await reconcileQuoteDeliveryTasks(), { quotesCreated: 0, tasksCreated: 0 });

  await Project.updateOne({ _id: project._id }, { $set: { status: 'Completed' } });
  await Lead.updateOne({ _id: lead._id }, { $set: { status: 'Archived' } });
  assert.deepEqual(await reconcileQuoteDeliveryTasks(), { quotesCreated: 0, tasksCreated: 0 });
  await Lead.updateOne({ _id: lead._id }, { $set: { status: 'Converted' } });
  const { quotesCreated, tasksCreated, deliveryTasks } = await reconcileQuoteDeliveryTasks({ leadId: lead.id, includeTasks: true });
  assert.equal(quotesCreated, 1);
  assert.equal(tasksCreated, 2);
  assert.deepEqual(deliveryTasks.map(task => task.title), ['Deliver Reels', 'Deliver Edited photos']);
  assert.ok(deliveryTasks.every(task => String(task.lead) === lead.id && task.clientVisible === false));
  assert.deepEqual(await reconcileQuoteDeliveryTasks({ leadId: lead.id, includeTasks: true }), {
    quotesCreated: 0, tasksCreated: 0, deliveryTasks: [],
  });
  assert.ok((await Quote.findById(fallback.id)).deliveryTasksCreatedAt instanceof Date);
  assert.equal(await Task.countDocuments({ lead: unrelated._id }), 0);
});

test('interruption rolls delivery tasks, enquiry membership and completion marker back together', dbTest, async t => {
  await openFixture(t);
  const lead = await Lead.create({ name: 'Sample client', email: 'sample@example.test', status: 'Converted' });
  await Task.create({ title: 'Edit photos', lead: lead._id, status: 'completed' });
  const quote = await quoted({ lead: lead._id });
  let interrupted = true;
  const original = Task.findOneAndUpdate;
  t.mock.method(Task, 'findOneAndUpdate', function (filter, ...args) {
    if (interrupted && filter.templateKey.endsWith(':1')) throw new Error('Synthetic interruption');
    return original.call(this, filter, ...args);
  });
  await assert.rejects(reconcileQuoteDeliveryTasks(), /Synthetic interruption/);
  assert.equal(await Task.countDocuments({ templateKey: /^quote-delivery:/ }), 0);
  assert.equal((await Lead.findById(lead.id)).tasks.length, 0);
  assert.equal((await Quote.findById(quote.id)).deliveryTasksCreatedAt, undefined);
  interrupted = false;
  assert.deepEqual(await reconcileQuoteDeliveryTasks(), { quotesCreated: 1, tasksCreated: 2 });
  assert.equal((await Lead.findById(lead.id)).tasks.length, 2);
});

test('snapshot recovery respects archived, superseded and ambiguous records and preserves completed stages', dbTest, async t => {
  await openFixture(t);
  const pendingProductionTemplate = { id: 'active', name: 'Active', stages: [
    { title: 'First', category: 'Other', dueDays: 1 },
    { title: 'Second', category: 'Other', dueDays: 3 },
  ] };
  const lead = await Lead.create({ name: 'Sample', email: 'sample@example.test', status: 'Converted' });
  const waiting = async fields => quoted({ lead: lead.id, autoCreateDeliveryTasks: false, pendingProductionTemplate, ...fields });
  const archivedLead = await Lead.create({ name: 'Earlier', email: 'older@example.test', status: 'Archived' });
  const superseded = await Lead.create({ name: 'Revised', email: 'newer@example.test', status: 'Converted',
    quotationId: new mongoose.Types.ObjectId() });
  const blocked = [];
  for (const fields of [{ lead: archivedLead.id }, { lead: superseded.id }, { status: 'Archived' },
    { status: 'Cancelled' }, { archivedAt: new Date() }, { acceptedAt: null }, { lead: null }, { status: 'Sent' }])
    blocked.push(await waiting(fields));
  const contactId = new mongoose.Types.ObjectId();
  const job = await Project.create({ name: 'New job', status: 'Archived', contactId });
  const assigned = await Lead.create({ name: 'Assigned', email: 'assigned@example.test', contactId,
    studioProjectId: job.id, status: 'Converted' });
  const queued = await waiting({ lead: null, studioProjectId: job.id, contactId });
  blocked.push(await waiting({ lead: lead.id, studioProjectId: job.id, contactId }));
  const previous = await Task.create({ lead: assigned.id, title: 'Edited stage', templateKey: 'active:0', status: 'completed' });
  await reconcileQuoteDeliveryTasks();
  assert.equal(await Task.countDocuments(), 1);
  await Project.updateOne({ _id: job.id }, { $set: { status: 'Booked' } });
  await reconcileQuoteDeliveryTasks();
  assert.equal(await Task.countDocuments(), 2);
  assert.equal((await Task.findById(previous.id)).status, 'completed');
  assert.equal((await Task.findById(previous.id)).title, 'Edited stage');
  assert.equal((await Lead.findById(assigned.id)).tasks.length, 2);
  assert.equal((await Quote.findById(queued.id)).pendingProductionTemplate, undefined);
  assert.equal(await Quote.countDocuments({ _id: { $in: blocked.map(item => item._id) },
    pendingProductionTemplate: { $exists: true } }), blocked.length);
});
