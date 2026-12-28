const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveDeadlineBase, dueAtEndOfDay } = require('../utils/productionDeadlines');
const { startRegistry } = require('./platformRegistry');

test('last shoot or project end wins, excluding the exclusive end of all-day sessions and midnight', () => {
  const base = { timezone: 'Asia/Kolkata', project: { endDate: '2026-12-22' }, lead: { eventDate: '2026-12-20' } };
  const choose = options => resolveDeadlineBase({ ...base, ...options });
  assert.equal(choose({ allDayEnd: '2026-12-22' }).source, 'projectEnd');
  assert.deepEqual(choose({ allDayEnd: '2026-12-24', timedEnd: '2026-12-23T18:30:00Z' }),
    { day: '2026-12-23', source: 'session', timezone: base.timezone });
  assert.equal(choose({ timedEnd: '2026-12-23T18:30:00.001Z' }).day, '2026-12-24');
  assert.equal(choose({ project: null }).source, 'enquiry');
  assert.equal(choose({ project: { startDate: '2026-12-20' } }).source, 'projectStart');
  assert.equal(choose({ project: null, lead: {}, now: '2026-12-23T18:30:00.000Z' }).day, '2026-12-24');
});

test('date-only fields remain studio calendar dates and deadline days respect DST', () => {
  const timezone = 'America/New_York';
  const spring = resolveDeadlineBase({ timezone, lead: { eventDate: new Date('2027-03-13') } });
  assert.equal(spring.day, '2027-03-13');
  assert.equal(dueAtEndOfDay(spring, 0).toISOString(), '2027-03-14T04:59:59.999Z');
  assert.equal(dueAtEndOfDay(spring, 1).toISOString(), '2027-03-15T03:59:59.999Z');
  const autumn = resolveDeadlineBase({ timezone, allDayEnd: '2027-11-08' });
  assert.equal(dueAtEndOfDay(autumn, 0).toISOString(), '2027-11-08T04:59:59.999Z');
});

test('preview and application share the session schedule, skip unrelated records and preserve manual work', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Needs a disposable test mongod', timeout: 60000,
}, async t => {
  const mongoose = require('mongoose');
  const Event = require('../models/Event'), Lead = require('../models/Lead'), Task = require('../models/Task');
  const Project = require('../models/StudioProject'), Config = require('../models/StudioConfig');
  const Quote = require('../models/Quotation');
  const { finishAcceptedProduction } = require('../services/productionTemplates');
  const routes = require('../routes/taskRoutes');
  await startRegistry(t);
  await Promise.all([Lead.init(), Event.init(), Project.init(), Config.init(), Task.init(), Quote.init()]);
  const template = { id: 'wedding', name: 'Wedding', stages: [
    { title: 'Backup', category: 'Other', dueDays: 0, clientVisible: false },
    { title: 'Film', category: 'Cinematic video', dueDays: 10, clientVisible: true },
  ] };
  await Config.create({ timezone: 'America/New_York', productionDefaults: { templates: [template] } });
  const project = await Project.create({ name: 'Test wedding', contactId: new mongoose.Types.ObjectId(),
    startDate: '2026-12-20', endDate: '2026-12-22', status: 'Booked' });
  const lead = await Lead.create({ name: 'Mira', email: 'sample@example.test', studioProjectId: project.id, eventDate: '2026-12-20' });
  const ids = { leadId: lead.id, templateId: template.id };
  const shoot = { title: 'Reception', studioProjectId: project.id, start: '2026-12-22T19:00Z', end: '2026-12-24T05:00Z' };
  await Event.insertMany([shoot, { ...shoot, type: 'Meeting', end: '2027-02-03T00:00Z' },
    { ...shoot, lead: new mongoose.Types.ObjectId(), end: '2027-03-04T00:00Z' },
    { ...shoot, lead: lead.id, studioProjectId: new mongoose.Types.ObjectId(), end: '2027-04-05T00:00Z' },
    { ...shoot, studioProjectId: null, end: '2027-05-06T00:00Z' }]);
  const request = async (path, input, moduleAccess) => {
    const route = routes.stack.find(item => item.route?.path === path).route.stack.at(-1).handle;
    const res = { code: 200, set() { return this; }, status(code) { this.code = code; return this; }, json(value) { this.data = value; } };
    await route({ user: { role: 'admin', moduleAccess }, query: input, body: input }, res);
    return res;
  };
  const preview = async () => (await request('/template-preview', ids)).data;
  assert.equal((await request('/template-preview', ids, ['production'])).code, 403);
  const scoped = await request('/template-preview', ids, ['production', 'enquiries']);
  assert.equal(scoped.data.day, undefined);
  assert.equal(scoped.data.source, undefined);
  const plan = await preview();
  assert.equal(plan.day, '2026-12-23');
  assert.deepEqual(plan.additions.map(item => item.day), ['2026-12-23', '2027-01-02']);
  assert.equal(await Task.countDocuments(), 0);
  await Event.create({ ...shoot, lead: lead.id, studioProjectId: null, allDay: true, startDate: '2026-12-24', endDateExclusive: '2026-12-26',
    start: '2026-12-23T18:30Z', end: '2026-12-25T18:30Z', dateTimezone: 'Asia/Kolkata' });
  assert.equal((await request('/apply-template', { ...ids, previewKey: plan.previewKey })).code, 409);
  assert.equal(await Task.countDocuments(), 0);
  const updated = await preview();
  assert.equal(updated.day, '2026-12-25');
  assert.equal((await request('/apply-template', { ...ids, previewKey: updated.previewKey })).code, 200);
  const tasks = await Task.find().sort('templateKey');
  assert.deepEqual(tasks.map(task => task.dueDate.toISOString()), ['2026-12-26T04:59:59.999Z', '2027-01-05T04:59:59.999Z']);
  await Task.updateOne({ _id: tasks[0].id }, { $set: { status: 'completed', dueDate: new Date('2027-02-09') } });
  const editedAt = (await Task.findById(tasks[0].id)).updatedAt;
  await Project.updateOne({ _id: project.id }, { $set: { endDate: '2026-12-28' } });
  assert.equal((await preview()).existing, 2);
  assert.deepEqual((await preview()).additions, []);
  assert.equal((await request('/apply-template', ids)).code, 200);
  assert.equal(await Task.countDocuments(), 2);
  const preserved = await Task.findById(tasks[0].id);
  assert.equal(preserved.status, 'completed');
  assert.deepEqual(preserved.updatedAt, editedAt);
  assert.equal(preserved.dueDate.toISOString(), '2027-02-09T00:00:00.000Z');

  const accepted = await Quote.create({ title: 'Wedding', clientName: lead.name, email: lead.email, status: 'Accepted',
    lead: lead.id, acceptedAt: new Date('2026-11-01'), pendingProductionTemplate: { ...template, id: 'additional' } });
  await finishAcceptedProduction(accepted.id, lead.id);
  assert.equal((await Task.findOne({ templateKey: 'additional:0' })).dueDate.toISOString(), '2026-12-29T04:59:59.999Z');
});
