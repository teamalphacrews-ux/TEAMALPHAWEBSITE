const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { createAuth } = require('../middleware/auth');
const { runInWorkspace } = require('../saas/tenantContext');
const { createAutomationRunner } = require('../services/studioAutomation');

const id = '2'.repeat(24);
const workspace = planId => ({ _id: id, databaseName: 'studio_' + id, planId });
const owner = { _id: id, role: 'admin', studioOwner: true };
const env = { JWT_SECRET: 'test-schedule-access' };
const token = jwt.sign({ user: { id, role: 'admin' }, planId: 'scale' }, env.JWT_SECRET);

async function request(planId, method, path, body, user = owner) {
  const auth = createAuth({
    User: { findById: () => ({ select: async () => user }) },
    verifySession: async () => null,
    env,
  });
  const studio = planId ? workspace(planId) : null;
  const req = {
    header: () => token, method, originalUrl: '/api' + path, body,
    saas: studio && { workspace: studio },
  };
  const res = {
    status(code) { this.code = code; return this; },
    json(value) { this.data = value; },
  };
  await runInWorkspace(studio, () => auth(req, res, err => {
    assert.ifError(err);
    res.passed = true;
  }));
  return res;
}

test('Starter blocks crew management and every assignment write even with owner access', async () => {
  for (const [method, path, body] of [
    ['GET', '/PHOTOGRAPHERS/'],
    ['GET', '/photographers/Someone/works'],
    ['DELETE', '/photographers/' + id],
    ['POST', '/photographers', { name: 'Crew' }],
    ['POST', '/leads', { people: ['Crew'] }],
    ['PATCH', '/leads/' + id, { people: [] }],
    ['POST', '/leads/' + id + '/remind/Someone'],
    ['POST', '/leads/' + id + '/tasks', { assignee: id }],
    ['PATCH', '/studio-projects/' + id + '/crew/?x=y', { action: 'assign', photographerId: id }],
    ['POST', '/calendar', { teamMembers: ['Crew'] }],
    ['PATCH', '/calendar/' + id, { teamMembers: [] }],
    ['POST', '/tasks', { assignee: id }],
    ['PATCH', '/tasks/' + id, { assignee: null }],
  ]) {
    const response = await request('starter', method, path, body);
    assert.equal(response.code, 403, path);
    assert.equal(response.data.feature, 'crew', path);
    assert.equal(response.data.requiredPlan, 'studio', path);
    assert.equal(response.data.code, 'PLAN_UPGRADE_REQUIRED', path);
    assert.equal(response.passed, undefined);
    for (const plan of ['studio', 'scale', null]) assert.ok((await request(plan, method, path, body)).passed, path);
  }
});

test('Starter keeps local scheduling, tasks and project work, and filters historical roster data without changing it', async () => {
  for (const [method, path, body] of [
    ['POST', '/calendar', { title: 'Session', teamMembers: [] }],
    ['PATCH', '/calendar/' + id, { location: 'Studio' }],
    ['POST', '/tasks', { title: 'Finish edits', assignee: '' }],
    ['POST', '/leads/' + id + '/tasks', { title: 'Plan session' }],
    ['PATCH', '/tasks/' + id, { status: 'completed' }],
    ['GET', '/studio-projects/' + id],
    ['GET', '/contacts/' + id],
    ['GET', '/dashboard'],
  ]) {
    const response = await request('starter', method, path, body);
    assert.ok(response.passed, path);
    const data = {
      title: 'Studio', production: { crew: [id], roster: [id], lead: { name: 'Client', people: [id] } },
      sessions: [{ title: 'Session', teamMembers: [id] }], tasks: [{ title: 'Edit', assignee: id }],
    };
    response.json(data);
    assert.deepEqual(response.data, {
      title: 'Studio', production: { lead: { name: 'Client' } },
      sessions: [{ title: 'Session' }], tasks: [{ title: 'Edit' }],
    });
    assert.deepEqual(data.production.crew, [id]);
    const plus = await request('studio', method, path, body);
    plus.json(data);
    assert.deepEqual(plus.data, data);
  }
  const restricted = await request('studio', 'POST', '/tasks', { assignee: id }, { _id: id, role: 'admin', moduleAccess: ['production'] });
  assert.equal(restricted.data.code, 'MODULE_ACCESS_DENIED');
});

test('Google sync is paid, but a downgraded owner can check status and disconnect', async () => {
  for (const [method, path] of [['POST', '/calendar/connect'], ['GET', '/calendar/SYNC-now/?manual=1'], ['HEAD', '/calendar/sync-now']]) {
    const response = await request('starter', method, path);
    assert.equal(response.code, 403);
    assert.equal(response.data.feature, 'googleCalendar');
    assert.ok((await request('studio', method, path)).passed);
    assert.ok((await request('scale', method, path)).passed);
  }
  assert.ok((await request('starter', 'GET', '/calendar/sync-status')).passed);
  assert.ok((await request('starter', 'POST', '/calendar/disconnect-google')).passed);
});

test('crew assignment notices pause until the plan includes crew again', async () => {
  let scans = 0;
  const run = createAutomationRunner({
    Config: { findOne: async () => ({ automation: {
      notifyAssignments: true, notifyQuoteAccepted: false, notifyPaymentOverdue: false,
      notifyDeliveryDue: false, dailyDigestEnabled: false,
    } }) },
    Event: { find() {
      scans++;
      return { select: () => ({ lean: () => ({ cursor: () => [] }) }) };
    } },
  });
  await runInWorkspace(workspace('starter'), run);
  assert.equal(scans, 0);
  await runInWorkspace(workspace('studio'), run);
  assert.equal(scans, 1);
});

test('project delivery remains available after downgrading without loading the crew roster', async t => {
  const { productionFor } = require('../services/projectWorkspace');
  const Lead = require('../models/Lead');
  const Task = require('../models/Task');
  const Photographer = require('../models/Photographer');
  const lead = { _id: id, studioProjectId: id, name: 'Client' };
  const tasks = [{ title: 'Deliver photographs' }];
  t.mock.method(Lead, 'find', () => ({
    select(fields) {
      assert.doesNotMatch(fields, /people/);
      return { lean: async () => [lead] };
    },
  }));
  t.mock.method(Task, 'find', query => ({
    select(fields) {
      assert.equal(query.lead, id);
      assert.equal(fields, '-assignee');
      return { sort: () => ({ lean: async () => tasks }) };
    },
  }));
  t.mock.method(Photographer, 'find', () => assert.fail('Roster should not load'));
  const project = await runInWorkspace(workspace('starter'), () => productionFor({ _id: id }));
  assert.deepEqual(project, { lead, tasks, warning: '' });
});
