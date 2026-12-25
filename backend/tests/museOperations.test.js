'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { catalog } = require('../services/muse/catalog');
const tools = catalog(require('../services/muse/operations'));
const records = require('../utils/contactRecords');
const { taskValues } = require('../utils/productionTask');
const { reportOptions } = require('../utils/legacyFinanceReport');

const leadId = 'aa'.repeat(12);
const contactId = 'b1'.repeat(12);
const projectId = 'c2'.repeat(12);
const taskId = 'd3'.repeat(12);
const assigneeId = 'e4'.repeat(12);
const creationKey = 'f5'.repeat(16);
const requestId = 'test-request-0001';
const client = { name: 'Maya Sen', email: 'maya@example.test' };
const leak = { cloudPassword: 'private', password: 'private', cloudLink: 'https://private.test', webhookEventId: 'private' };
const lead = { _id: leadId, ...client, ...leak, status: 'Follow-up', followUpDate: '2028-02-29T00:00:00Z' };
const project = { _id: projectId, name: 'Portraits', contactId: { _id: contactId, ...leak }, leadId: lead };
const crew = { _id: assigneeId, name: 'Nila', specialty: 'EDITOR', status: 'Active', phone: 'private' };
const task = { _id: taskId, title: 'Select photos', lead, assignee: crew, status: 'pending', deliveryUrl: 'https://private.test' };

function route(name, input) {
  const tool = tools.get(name);
  const args = tool.access === 'read' ? input : { ...input, requestId };
  assert.ok(tool.valid(args), JSON.stringify(tool.valid.errors));
  return tool.route(args, creationKey);
}
const result = (name, data, input = {}) => JSON.parse(JSON.stringify(tools.get(name).project(data, input)));
const noLeak = value => assert.doesNotMatch(JSON.stringify(value), /private\.test|:"private"|cloudPassword|webhookEventId|deliveryUrl|googleEventId|shareToken/);

test('Muse limits writes to native business fields and paths', () => {
  for (const [name, input] of [
    ['create_lead', { ...client, createAccount: true }],
    ['create_lead', { ...client, email: 'malformed' }],
    ['create_lead', { ...client, status: 'Converted' }],
    ['create_lead', { ...client, name: '    ' }],
    ['update_lead', { leadId, paymentStatus: 'Paid' }],
    ['update_lead', { leadId, people: ['Nila'] }],
    ['update_lead', { leadId, cloudPassword: 'private' }],
    ['update_contact', { contactId, role: 'admin' }],
    ['create_task', { title: 'Share', clientVisible: true }],
    ['update_task', { taskId, deliveryUrl: 'https://private.test' }],
    ['update_project', { projectId, contactId }],
  ]) assert.equal(tools.get(name).valid({ requestId, ...input }), false, name);

  for (const tool of tools.values()) {
    for (const key of tool.input.required.filter(field => field.endsWith('Id') && field !== 'requestId')) {
      const args = { leadId, contactId, taskId, projectId, assigneeId, [key]: '../settings' };
      assert.throws(() => tool.route(args), { status: 400 }, tool.name);
    }
  }
  for (const [name, input] of [
    ['update_task', { taskId }], ['update_lead', { leadId }], ['update_contact', { contactId }], ['update_project', { projectId }],
    ['update_lead', { leadId, followUpDate: '2027-02-29' }],
    ['update_task', { taskId, status: 'pending', productionStage: 'Delivered' }],
  ]) assert.throws(() => route(name, input), { status: 400 });
});

test('Lead filters precede paging and exact lookup can reach records beyond the first page', () => {
  const rows = Array.from({ length: 30 }, (_, index) => ({ ...lead, _id: index.toString(16).padStart(24, '0') }));
  rows.push({ ...lead, status: 'Archived' }, { ...lead, status: 'Converted' }, { ...lead, followUpDate: null }, lead);
  const filters = { search: 'MAYA', status: 'Active', followUpFrom: '2028-02-29', followUpThrough: '2028-02-29', limit: 25 };
  assert.deepEqual(route('list_leads', filters), { method: 'GET', path: '/api/leads' });
  const first = result('list_leads', rows, filters);
  assert.equal(first.matched, 31);
  assert.equal(first.items.length, 25);
  assert.equal(first.nextOffset, 25);
  const second = result('list_leads', rows, { ...filters, offset: first.nextOffset });
  assert.equal(second.items.length, 6);
  assert.equal(second.nextOffset, null);
  assert.equal(result('list_leads', rows, { search: 'private' }).matched, 0);
  assert.deepEqual(route('get_lead', { leadId }), { method: 'GET', path: '/api/leads' });
  const detail = result('get_lead', [...rows.slice(0, 30), {
    ...lead, tasks: [task], people: ['Nila', leak], notes: 'Review https://private.test or /quote/private.test\nBearer private.test\npassword: private.test',
  }], { leadId: leadId.toUpperCase() });
  assert.equal(detail.id, leadId);
  assert.equal(detail.tasks[0].id, taskId);
  assert.deepEqual(detail.crew, ['Nila']);
  noLeak([first, second, detail]);
  assert.throws(() => result('get_lead', rows, { leadId: contactId }), { status: 404 });
  assert.throws(() => result('list_leads', rows, { followUpThrough: '2027-02-29' }), { status: 400 });
});

test('Lead creation, follow-up, project linking and booking remain distinct native operations', () => {
  const enquiry = { ...client, eventDate: '2028-05-02', eventType: 'Portraits', followUpDate: '2028-02-29' };
  assert.deepEqual(route('create_lead', enquiry), {
    method: 'POST', path: '/api/leads', body: { ...enquiry, creationKey },
  });
  assert.deepEqual(route('update_lead', { leadId, followUpDate: '', notes: 'Confirmed date' }), {
    method: 'PATCH', path: '/api/leads/' + leadId, body: { followUpDate: null, notes: 'Confirmed date' },
  });
  assert.deepEqual(route('convert_lead_to_project', { leadId }), {
    method: 'POST', path: '/api/leads/' + leadId + '/project', body: {},
  });
  const linked = result('convert_lead_to_project', { lead: { ...lead, contactId, studioProjectId: projectId }, project });
  assert.equal(linked.projectId, projectId);
  assert.equal(linked.project.contactId, contactId);
  assert.equal(linked.lead.projectId, projectId);
  assert.equal(linked.lead.status, 'Follow-up');
  noLeak(linked);
  assert.deepEqual(route('update_lead', { leadId, status: 'Converted' }).body, { status: 'Converted' });
});

test('Native lead edits from Muse do not relink legacy logins or copy gallery credentials', async t => {
  const router = require('../routes/leadroutes');
  const handler = router.stack.find(layer => layer.route?.path === '/:id' && layer.route.methods.patch).route.stack[0].handle;
  const Lead = require('../models/Lead');
  const User = require('../models/User');
  const input = { leadId, email: 'revised@example.test' };
  const { body } = route('update_lead', input);
  const updated = { ...lead, ...body };
  const original = Promise.resolve(lead);
  original.populate = async () => updated;
  t.mock.method(Lead, 'findById', () => original);
  t.mock.method(Lead, 'findOneAndUpdate', async () => updated);
  const portal = t.mock.method(User, 'findOneAndUpdate', async () => {});
  let saved;
  await handler({ museOperation: true, params: { id: leadId }, body }, { json: value => { saved = value; } });
  assert.equal(saved.email, input.email);
  assert.equal(portal.mock.callCount(), 0);
  noLeak(result('update_lead', saved));
});

test('Contacts, projects, notes and crew use native identifiers and bounded summaries', () => {
  const person = { firstName: 'Maya', lastName: 'Sen', email: client.email, contactType: 'Lead' };
  const createdContact = route('create_contact', person);
  assert.equal(createdContact.body.creationKey, creationKey);
  assert.equal(records.contact(createdContact.body).email, client.email);
  const amended = route('update_contact', { contactId, city: 'Chennai' });
  assert.equal(amended.path, '/api/contacts/' + contactId);
  assert.deepEqual(records.contact(amended.body, true), { city: 'Chennai' });
  const about = result('get_contact', { contact: { ...person, _id: contactId }, projects: [project], invoices: [leak] });
  assert.equal(about.projects[0].id, projectId);
  assert.equal(result('list_contacts', [person], { search: 'Maya Sen' }).matched, 1);
  const newProject = route('create_project', { name: project.name, contactId, startDate: '2028-02-29' });
  assert.equal(newProject.body.creationKey, creationKey);
  assert.equal(records.project(newProject.body).contactId, contactId);
  const edit = route('update_project', { projectId, status: 'Booked' });
  assert.deepEqual(records.project(edit.body, true), { status: 'Booked' });
  const note = route('add_project_note', { projectId, note: 'Bring softboxes' });
  assert.equal(note.path, '/api/studio-projects/' + projectId + '/notes');
  assert.equal(records.note(note.body).body, 'Bring softboxes');
  assert.deepEqual(route('assign_project_crew', { projectId, assigneeId }), {
    method: 'PATCH', path: '/api/studio-projects/' + projectId + '/crew', body: { action: 'assign', photographerId: assigneeId },
  });
  assert.deepEqual(result('assign_project_crew', { success: true }, { projectId, assigneeId }), { success: true, projectId, assigneeId });
  const directory = result('list_crew', [crew], { status: 'Active', search: 'editor' });
  assert.equal(directory.items[0].id, assigneeId);
  const details = result('get_project', {
    project: { ...project, notes: Array(20).fill({ body: 'Light check', ...leak }) },
    production: { crew: [crew], tasks: Array(40).fill(task), roster: [leak] }, documents: [leak],
  });
  assert.equal(details.notes.length, 5);
  assert.equal(details.tasks.length, 25);
  assert.equal(details.crew[0].id, assigneeId);
  assert.equal(result('list_projects', [project], { contactId }).matched, 1);
  noLeak([about, directory, details]);
});

test('Tasks translate lead and crew assignments and project only safe fields', () => {
  const created = route('create_task', { title: task.title, assigneeId, leadId, dueDate: '2028-03-01' });
  assert.equal(created.body.creationKey, creationKey);
  assert.equal(created.path, '/api/tasks');
  const native = taskValues(created.body);
  assert.equal(native.lead, leadId);
  assert.equal(native.assignee, assigneeId);
  assert.equal(native.clientVisible, false);
  const patch = route('update_task', { taskId, productionStage: 'Editing', dueDate: '', assigneeId });
  assert.deepEqual(patch, {
    method: 'PATCH', path: '/api/tasks/' + taskId, body: { productionStage: 'Editing', dueDate: null, assignee: assigneeId },
  });
  const found = result('list_tasks', [{ ...task, dueDate: native.dueDate }], { leadId, assigneeId, dueThrough: '2028-03-01' });
  assert.equal(found.matched, 1);
  assert.equal(found.items[0].assigneeName, 'Nila');
  assert.equal(found.items[0].leadId, leadId);
  noLeak(found);
});

test('Schedule overlap respects exclusive ends, all-day events and local calendar boundaries', () => {
  const filters = { from: '2028-03-01', until: '2028-03-02', timezone: 'Asia/Kolkata', projectId, search: 'nila' };
  assert.deepEqual(route('list_calendar_events', filters), { method: 'GET', path: '/api/calendar' });
  const start = '2028-02-29T18:30:00Z', end = '2028-03-01T18:30:00Z';
  const event = { start, end, studioProjectId: projectId, teamMembers: ['Nila'], googleEventId: 'private', description: 'private' };
  const calendar = result('list_calendar_events', [
    { ...event, start: '2028-02-29T18:00:00Z', end: start },
    { ...event, start: '2028-02-29T18:00:00Z', end: '2028-02-29T18:31:00Z' },
    { ...event, allDay: true, startDate: '2028-03-01', endDateExclusive: '2028-03-02' },
    { ...event, start: end, end: '2028-03-01T19:30:00Z' },
  ], filters);
  assert.equal(calendar.matched, 2);
  assert.equal(calendar.items[1].endDateExclusive, filters.until);
  noLeak(calendar);
  assert.throws(() => result('list_calendar_events', [], { ...filters, until: filters.from }), { status: 400 });
  assert.throws(() => result('list_calendar_events', [], { ...filters, timezone: 'Unknown' }), { status: 400 });
});

test('Annual financial reports use validated string queries and expose aggregate values only', () => {
  const report = route('get_finance_overview', { source: 'invoices', year: 2028 });
  assert.deepEqual(report, { method: 'GET', path: '/api/finance/overview', query: { source: 'invoices', year: '2028' } });
  assert.equal(reportOptions(report.query).year, 2028);
  assert.deepEqual(result('get_finance_overview', { year: 2028, annualProfit: null, annualSales: 600, invoices: [leak] }),
    { year: 2028, annualProfit: null, annualSales: 600 });
});
