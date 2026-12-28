const test = require('node:test');
const assert = require('node:assert/strict');

test('Crew fees respect tenant, assignment, plan, revision and project contribution', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires a disposable local Mongo replica set',
}, async t => {
  const app = await require('../integration/supportFixture.cjs').fixture(t);
  const owner = await app.studio('Sample Crew', 'Tara');
  const other = await app.studio('Separate Crew', 'Navin');
  const { Workspace } = require('../saas/models');
  const plan = (studio, planId) => Workspace.findByIdAndUpdate(studio.scope.workspaceId, { $set: { planId } }, { new: true });
  const workspace = await plan(owner, 'scale');
  await plan(other, 'studio');
  const { runInWorkspace } = require('../saas/tenantContext');
  const withStudio = fn => runInWorkspace(workspace, () => require('../services/studioArchiveGate').withShared(fn));
  const { projectId, memberId, eventId, otherMember } = await withStudio(async () => {
    const contact = await require('../models/StudioContact').create({ firstName: 'Anu', email: 'anu@example.test' });
    const project = await require('../models/StudioProject').create({ contactId: contact._id, name: 'Sample Wedding' });
    const crew = require('../models/Photographer');
    const person = await crew.create({ name: 'Tia', email: 'camera@example.test' });
    const otherMember = await crew.create({ name: 'Lia', email: 'editor@example.test' });
    const event = await require('../models/Event').create({ studioProjectId: project._id, title: 'Mehendi',
      start: new Date(), end: new Date(Date.now() + 3600000), teamMembers: [person.name] });
    const lead = await require('../models/Lead').create({ name: 'Anu', email: 'anu@example.test', status: 'Converted',
      totalAmount: 150000, depositAmount: 0, paymentStatus: 'Unpaid', studioProjectId: project.id });
    await require('../models/Invoice').create({ leadId: lead._id, clientName: lead.name, documentNumber: 'DEMO-2001',
      total: 150000, documentStatus: 'Sent', invoiceDate: new Date(), status: 'Pending', studioProjectId: project.id });
    return { projectId: project.id, memberId: person.id, eventId: event.id, otherMember: otherMember.id };
  });
  async function call(route, body, method = body ? 'POST' : 'GET', token = owner.session.token) {
    const response = await fetch(app.base + '/api/studio/' + route, {
      method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: body && JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }
  const path = 'finance/crew';
  const current = async () => (await call('finance')).body;
  const choices = await call(path);
  assert.equal(choices.status, 200, choices.body.error);
  assert.equal(choices.body.members.length, 2);
  assert.equal(choices.body.members[0].email, undefined);
  assert.equal(choices.body.events[0]._id, eventId);
  const fee = { projectId, memberId, eventId, ratePaise: 999999, units: 2, unit: 'day', dueDate: '2026-01-11', verified: true };
  for (const invalid of [{ memberId: otherMember }, { projectId: memberId }, { verified: false }, { unit: 'flat' },
    { units: 0.5 }, { ratePaise: 0 }, { ratePaise: 0.1 }, { dueDate: '2026-02-31' }]) {
    assert.equal((await call(path, { ...fee, ...invalid })).status, 400);
  }
  assert.equal((await call(path, fee, 'POST', other.session.token)).status, 400);
  const adds = await Promise.all([call(path, fee), call(path, fee)]);
  assert.deepEqual(adds.map(item => item.status).sort(), [201, 409], JSON.stringify(adds));
  const id = adds.find(item => item.status === 201).body.id;
  const rowPath = path + '/' + id;
  const initial = await current();
  assert.equal(initial.matches[0].margin.pending, 1999998);
  assert.equal(initial.entries[0].crewFee.name, 'Tia');
  assert.equal(initial.entries[0].crewActor, undefined);
  assert.equal(initial.entries[0].crewAssignment, undefined);
  assert.equal((await call('ledger/' + id, { title: 'Override', type: 'expense', status: 'Paid', amount: 25,
    category: 'Travel', date: '2026-01-01' }, 'PUT')).status, 404);
  const revise = await call(rowPath, { ...fee, revision: 0, ratePaise: 1000000 }, 'PUT');
  assert.equal(revise.status, 200, revise.body.error);
  assert.equal(revise.body.balancePaise, 2000000);
  const pay = values => call(rowPath + '/payments', { amountPaise: 750029, revision: 1,
    verified: true, date: '2026-01-08', ...values });
  for (const invalid of [{ amountPaise: 2000001 }, { date: '2100-01-01' }, { verified: false }])
    assert.equal((await pay(invalid)).status, 400);
  assert.equal((await pay({ revision: 0 })).status, 409);
  const results = await Promise.all([pay(), pay()]);
  assert.deepEqual(results.map(item => item.status).sort(), [200, 409], JSON.stringify(results));
  const split = await current();
  assert.equal(split.entries.length, 2);
  assert.equal(split.matches[0].margin.paid, 750029);
  assert.equal(split.matches[0].margin.pending, 1249971);
  assert.equal(split.matches[0].margin.net, 13000000);
  assert.equal((await call(rowPath, { ...fee, revision: 2 }, 'PUT')).status, 409);
  const done = await pay({ amountPaise: 1249971, revision: 2 });
  assert.equal(done.status, 200, done.body.error);
  assert.equal(done.body.balancePaise, 0);
  const final = await current();
  assert.equal(final.entries.length, 2);
  assert.equal(final.matches[0].margin.paid, 2000000);
  assert.equal(final.matches[0].margin.pending, 0);
  assert.equal(final.matches[0].margin.net, 13000000);
  assert.equal((await pay({ revision: 3 })).status, 409);
  assert.equal((await call(path, { ...fee, eventId: null, memberId: otherMember })).status, 201);
  await plan(owner, 'starter');
  assert.equal((await call(path)).status, 403);
  assert.equal((await call(path, fee)).status, 403);
  const downgraded = await current();
  assert.ok(downgraded.entries.every(row => row.managedExpense && !row.crewFee && !row.crewFeeId));
  assert.equal(downgraded.matches[0].margin, undefined);
});
