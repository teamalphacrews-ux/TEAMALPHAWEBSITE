const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const { fixture } = require('./supportFixture.cjs');

const key = () => randomBytes(16).toString('hex');

test('studio saves work without allocating a collection, including concurrent retries', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'requires a disposable local replica set',
}, async t => {
  const { base, studio } = await fixture(t);
  const first = await studio('Harbour Test', 'Mira');
  const second = await studio('Meadow Test', 'Evan');
  const connection = owner => mongoose.connection.useDb('studio_' + owner.scope.workspaceId, { useCache: true });
  const db = connection(first);
  const receipts = db.models.ManualCreationReceipt;
  const operations = db.db.collection('studiooperationleases');
  const collections = async () => (await db.db.listCollections({}, { nameOnly: true }).toArray()).map(r => r.name).sort();
  const before = await collections();
  assert.ok(before.includes(operations.collectionName));
  assert.ok(!before.includes(receipts.collection.name));
  const blocked = t.mock.method(receipts, 'createCollection', async () => {
    throw Object.assign(new Error('already using 500 collections of 500'), { code: 8000 });
  });
  const save = async (path, body, owner = first) => {
    const response = await fetch(base + '/api/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-auth-token': owner.session.token },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  };
  const twice = async (path, body) => {
    const results = await Promise.all([save(path, body), save(path, body)]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 201], JSON.stringify(results));
    assert.ok(results[0].data._id);
    assert.equal(results[0].data._id, results[1].data._id);
    return results[0].data;
  };

  const contact = { firstName: 'Jules', lastName: 'K', email: 'jules@example.test', phone: '9000000001',
    company: '', contactType: 'Client', creationKey: key() };
  const client = await twice('contacts', contact);
  assert.equal((await save('contacts', { ...contact, company: 'Changed' })).status, 409);
  assert.equal((await save('tasks', { title: 'Conflicting key', creationKey: contact.creationKey })).status, 409);
  const project = await twice('studio-projects', { name: 'Example wedding', contactId: client._id, creationKey: key() });
  await twice('tasks', { title: 'Prepare album', creationKey: key() });
  const linked = await save('tasks', { title: 'Choose proofs', lead: project.leadId, creationKey: key() });
  assert.equal(linked.status, 201);
  assert.equal(linked.data.lead, project.leadId);
  assert.equal(await db.db.collection('leads').countDocuments(), 1);
  assert.equal(await db.db.collection('studioprojects').countDocuments(), 1);
  assert.equal(await db.db.collection('tasks').countDocuments(), 2);
  assert.equal(await db.db.collection('studiocontacts').countDocuments(), 1);
  const saved = await operations.find({ _id: /^create:/ }).toArray();
  assert.equal(saved.length, 4);
  assert.ok(saved.every(row => !row.expiresAt && !row.until && row.fingerprint && row.recordId));
  for (const value of [contact.email, contact.phone, contact.creationKey]) {
    assert.ok(!JSON.stringify(saved).includes(value));
  }
  assert.deepEqual(await collections(), before);
  assert.equal(blocked.mock.callCount(), 0);

  const enquiry = { name: 'Fictional client', email: 'enquiry@example.test', creationKey: key() };
  const lead = await save('leads', enquiry);
  const replay = await save('leads', enquiry);
  assert.equal(lead.status, 200);
  assert.equal(replay.status, 200);
  assert.equal(lead.data._id, replay.data._id);
  assert.equal(await db.db.collection('leads').countDocuments({ email: enquiry.email }), 1);
  assert.equal(await db.db.collection('notifications').countDocuments({ type: 'Lead' }), 1);

  const other = await save('contacts', contact, second);
  assert.equal(other.status, 201);
  assert.notEqual(other.data._id, client._id);
  assert.equal(await connection(second).db.collection('studiooperationleases').countDocuments({ _id: /^create:/ }), 1);
  assert.equal(await mongoose.connection.db.collection('manualcreationreceipts').countDocuments(), 0);

  // Losing the receipt must also roll back the contact and the monthly charge.
  const failed = { ...contact, email: 'recovery@example.test', company: 'Example', creationKey: key() };
  const logs = t.mock.method(console, 'error', () => {});
  const denial = t.mock.method(db.models.WorkspaceCreationReceipt, 'create', async () => {
    throw Object.assign(new Error('private: ' + failed.email), { code: 8000 });
  });
  const rejected = await save('contacts', failed);
  assert.equal(rejected.status, 503);
  const reference = rejected.data.error.match(/reference: ([a-f0-9]{8})/)[1];
  assert.ok(logs.mock.calls.some(c => c.arguments.includes(reference) && c.arguments.includes(8000)));
  assert.ok(!JSON.stringify([rejected, logs.mock.calls.map(c => c.arguments)]).includes(failed.email));
  assert.equal(await db.db.collection('studiocontacts').countDocuments(), 1);
  denial.mock.restore();
  assert.equal((await save('contacts', failed)).status, 201);
  const { recordUsage } = await require('../saas/models').Workspace.findById(first.scope.workspaceId).select('+recordUsage').lean();
  assert.equal(Object.values(recordUsage).reduce((n, row) => n + row.clients, 0), 2);
});
