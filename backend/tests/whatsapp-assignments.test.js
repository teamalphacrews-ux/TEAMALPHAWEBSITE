const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('../integration/supportFixture.cjs');
const { runInWorkspace } = require('../saas/tenantContext');
const { assignmentCandidates, recheckAssignment } = require('../services/whatsappAssignments');

const crew = 'crewAssignment', editor = 'editorAssignment';
const day = 86400000;
const scan = (...args) => Array.fromAsync(assignmentCandidates(...args));

test('assignment scans cannot use standalone data or an invalid workspace', async () => {
  const tenant = 'a'.repeat(24);
  assert.deepEqual(await scan(crew, new Date(1), new Date(), '', tenant), []);
  await runInWorkspace({ _id: tenant, databaseName: 'studio_' + tenant }, async () => {
    assert.deepEqual(await scan(crew, null, new Date(), '', tenant), []);
    assert.deepEqual(await scan(editor, new Date(1), new Date(), '', 'b'.repeat(24)), []);
    assert.deepEqual(await scan('delivery', new Date(1), new Date(), '', tenant), []);
  });
});

test('roster, calendar and tasks bind assignment notifications to current explicit consent', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Provide an isolated local MongoDB executable',
}, async t => {
  const f = await fixture(t, ({ app }) => {
    const middleware = [
      require('express').json(), require('../saas/access').createWorkspaceMiddleware(),
      require('../services/studioArchiveGate').middleware(), (req, _res, next) => { req.io = app.get('io'); next(); },
    ];
    t.mock.method(require('../services/googleCalendarService'), 'syncToGoogle', async () => {});
    t.mock.method(require('../services/ReminderService'), 'sendEventNotification', async () => {});
    app.use('/api/photographers', ...middleware, require('../routes/photographerRoutes'));
    app.use('/api/calendar', ...middleware, require('../routes/calendarRoutes'));
  });
  const studio = await f.studio('Fictional Studio', 'Sample');
  const tenant = studio.scope.workspaceId;
  const workspace = await require('../saas/models').Workspace.findByIdAndUpdate(tenant,
    { $set: { planId: 'scale' } }, { returnDocument: 'after' });
  const api = async (path, body, status = 200, method = body ? 'PATCH' : 'GET') => {
    const response = await fetch(f.base + '/api/' + path, {
      method, body: body && JSON.stringify(body), headers: {
        Authorization: 'Bearer ' + studio.session.token, 'Content-Type': 'application/json',
      },
    });
    const data = await response.json();
    assert.equal(response.status, status, method + ' ' + path + ': ' + JSON.stringify(data));
    assert.doesNotMatch(JSON.stringify(data), /whatsappAssignmentPermission|whatsappAssignments|phoneKey|recordedBy/);
    return data;
  };
  const create = (path, body) => api(path, body, 201, 'POST');
  const client = require('../services/clientDispatch');
  const sent = [];
  const channels = require('../services/workspaceChannels');
  t.mock.method(channels, 'submitTemplate', async (kind, to, parameters, _graph, _config, hooks) => {
    if (!await hooks.authorize()) return { skipped: true };
    sent.push({ kind, to, parameters });
    await hooks.accepted('mock-assignment-' + sent.length);
    return { submitted: true };
  });
  Object.assign(process.env, {
    SAAS_WHATSAPP_APP_SECRET: 'test-application-secret', SAAS_WHATSAPP_VERIFY_TOKEN: 'test-verification-token',
    SAAS_STUDIO_CHANNELS: JSON.stringify({ [tenant]: { whatsapp: {
      token: 'fake-access-token-for-mocked-provider', language: 'en_US', version: 'v22.0', phoneNumberId: '1234567',
      businessAccountId: '999999', crewAssignment: 'crew_assigned', editorAssignment: 'editor_assigned',
    } } }),
  });
  const since = new Date(Date.now() - 60000);
  const events = (kind, start = since, now = new Date()) => scan(kind, start, now, '', tenant);
  const recheck = event => recheckAssignment(event, since, new Date(), '', tenant);
  const optIn = { whatsappAssignmentConsent: true };
  const alex = { name: 'Alex', email: 'alex@example.test', phone: '+1 202 555 0123' };
  const river = { name: 'River', email: 'river@example.test', phone: '+12025550124', specialty: 'EDITOR' };
  const date = new Date(Date.now() + 3 * day);
  const first = await create('photographers', { ...alex, whatsappAssignmentPermission: { grantedAt: new Date(), phoneKey: 'forged' } });
  assert.ok(!first.whatsappAssignmentConsentAt);
  const path = 'photographers/' + first._id;
  await api(path, { whatsappAssignmentConsent: 'true', phone: alex.phone }, 400);
  await api(path, { ...optIn, phone: '2025550123' }, 400);
  await api(path, optIn, 400);
  const event = await create('calendar', { title: 'Private booking', description: 'Private notes', location: 'Private address',
    start: date, end: new Date(+date + 3600000), teamMembers: ['Alex'] });
  const session = 'calendar/' + event._id;
  const granted = await api(path, { ...optIn, phone: alex.phone });
  assert.ok(granted.whatsappAssignmentConsentAt);
  const updated = await api(path, { phone: '+1 (202) 555-0123' });
  assert.equal(updated.whatsappAssignmentConsentAt, granted.whatsappAssignmentConsentAt);
  const second = await create('photographers', { ...river, ...optIn });
  assert.ok(second.whatsappAssignmentConsentAt);
  const directory = await api('photographers');
  assert.equal(directory.length, 2);
  assert.ok(directory.every(item => item.whatsappAssignmentConsentAt));
  await runInWorkspace(workspace, () => require('../services/studioArchiveGate').withShared(async () => {
    const Form = require('../models/EnquiryForm');
    const switches = { whatsappEditorAssignment: since, whatsappCrewAssignment: since };
    await Form.create({ _id: 'studio', enabled: true, whatsappEditorAssignment: true, whatsappCrewAssignment: true,
      whatsappSince: switches });
    assert.deepEqual(await events(crew), [], 'No backfill after opt-in');
    await api(session, { title: 'Private revision' });
    assert.deepEqual(await events(crew), []);
    await api(session, { teamMembers: [] });
    await api(session, { teamMembers: ['Alex'] });
    const [assignment] = await events(crew);
    assert.equal(assignment?.photographerId, first._id);
    assert.equal(assignment.phone, '+12025550123');
    assert.equal(assignment.parameters[0], 'Wedding');
    assert.equal(assignment.parameters.length, 2);
    assert.equal(assignment.eventId, event._id);
    assert.doesNotMatch(JSON.stringify(assignment), /Private|example.test|Alex/);
    assert.deepEqual(await recheck(assignment), assignment);
    assert.equal(await runInWorkspace(null, () => recheck(assignment)), null);
    assert.deepEqual(await events(crew, assignment.at), []);
    assert.deepEqual(await events(crew, since, new Date(+assignment.at + day)), []);
    await api(session, { teamMembers: ['River', 'Alex'] });
    const both = await events(crew);
    assert.equal(both.length, 2);
    assert.equal(both.find(item => item.photographerId === first._id).key, assignment.key);
    await api(session, { teamMembers: ['alex'] });
    assert.equal(await recheck(both.find(item => item.photographerId === second._id)), null);
    assert.equal((await events(crew))[0].key, assignment.key);
    const contact = await require('../models/StudioContact').create({ firstName: 'Private', email: 'private@example.test' });
    const project = await require('../models/StudioProject').create({ contactId: contact._id, name: 'Private project', status: 'Booked' });
    const lead = await require('../models/Lead').create({ name: 'Private', email: 'private@example.test',
      contactId: contact._id, studioProjectId: project._id, status: 'Converted' });
    const task = await create('tasks', { title: 'Private edit', lead: lead.id, assignee: first._id, deliveryType: 'Album' });
    const edit = 'tasks/' + task._id;
    assert.deepEqual(await events(editor), [], 'Non-editors do not receive editor tasks');
    await api(edit, { assignee: second._id });
    const [pending] = await events(editor);
    assert.equal(pending?.photographerId, second._id);
    assert.deepEqual(pending.parameters, ['Album', 'No due date']);
    assert.doesNotMatch(JSON.stringify(pending), /Private|example.test|River/);
    await api(edit, { title: 'Private revision', assignee: second._id });
    assert.deepEqual(await recheck(pending), pending);
    for (const [record, key, val] of [[project, 'status', 'Archived'], [lead, 'status', 'Archived'], [contact, 'archived', true]]) {
      const previous = record[key];
      record[key] = val;
      await record.save();
      assert.equal(await recheck(pending), null);
      record[key] = previous;
      await record.save();
    }
    await client.runClientUpdates();
    await client.runClientUpdates();
    assert.deepEqual(sent.map(item => [item.kind, item.to]), [[crew, '12025550123'], [editor, '12025550124']]);
    assert.ok(sent.every(item => item.parameters.length === 3));
    assert.doesNotMatch(JSON.stringify(sent), /Private|Alex|River|example.test/);
    await api(edit, { dueDate: date.toISOString().slice(0, 10) });
    assert.equal(await recheck(pending), null, 'Changed parameters invalidate the earlier snapshot');
    assert.equal((await events(editor))[0].key, pending.key);
    await client.runClientUpdates();
    assert.equal(sent.length, 2);
    await api(edit, { assignee: null });
    assert.deepEqual(await events(editor), []);
    await api(edit, { assignee: second._id });
    const [next] = await events(editor);
    assert.notEqual(next.key, pending.key);
    await api(edit, { status: 'completed' });
    assert.equal(await recheck(next), null);
    await api(edit, { status: 'pending' });
    assert.deepEqual(await events(editor), []);
    project.status = 'Archived';
    await project.save();
    await create('tasks', { title: 'Archived edit', lead: lead.id, assignee: second._id });
    project.status = 'Booked';
    await project.save();
    assert.deepEqual(await events(editor), [], 'No backfill when an archived project is reopened');
    const collision = await create('photographers', { name: ' ALEX ', email: 'other@example.test', phone: '+12025550125' });
    assert.equal(await recheck(assignment), null);
    await api('photographers/' + collision._id, { name: 'Another', phone: '+12025550123' });
    assert.deepEqual(await events(crew), [], 'Duplicate phone fails closed');
    await api('photographers/' + collision._id, { phone: '+12025550125' });
    assert.deepEqual(await recheck(assignment), assignment);
    const futureDay = new Date(+date + 5 * day).toISOString().slice(0, 10);
    const allDay = await create('calendar', { title: 'Private ceremony', teamMembers: ['River'],
      allDay: true, startDate: futureDay, endDateExclusive: new Date(+date + 6 * day).toISOString().slice(0, 10),
      dateTimezone: 'Asia/Kolkata' });
    const allDayAlert = (await events(crew)).find(item => item.eventId === allDay._id);
    assert.deepEqual(allDayAlert.parameters, ['Wedding', futureDay + ' (all day, Asia/Kolkata)']);
    await api('calendar/' + allDay._id, { teamMembers: [] });
    assert.equal(await recheck(allDayAlert), null);
    const changed = await api(path, { phone: '+12025550126' });
    assert.equal(changed.whatsappAssignmentConsentAt, null);
    assert.ok(changed.whatsappAssignmentRevokedAt);
    await api(path, { ...optIn, phone: alex.phone });
    assert.equal(await recheck(assignment), null, 'Consent cannot revive an older assignment');
    await api(session, { teamMembers: [] });
    await api(session, { teamMembers: ['Alex'] });
    const [fresh] = await events(crew);
    assert.notEqual(fresh.key, assignment.key);
    await api(path, { whatsappAssignmentConsent: false });
    assert.equal(await recheck(fresh), null);
    const optOut = require('../models/WhatsAppOptOut');
    await optOut.create({ _id: client.keyFor('12025550123'), revokedAt: new Date() });
    await api(path, { ...optIn, phone: alex.phone }, 409);
    const newer = await create('tasks', { title: 'New edit', assignee: second._id });
    assert.equal((await events(editor))[0].taskId, newer._id);
    await optOut.create({ _id: client.keyFor('12025550124'), revokedAt: new Date() });
    await client.runClientUpdates();
    assert.equal(sent.length, 2, 'A studio STOP overrides roster permission');
    const inactive = await api('photographers/' + second._id, { status: 'Inactive' });
    assert.ok(inactive.whatsappAssignmentRevokedAt);
    assert.deepEqual(await events(editor), []);
  }, { integrations: true }));
});
