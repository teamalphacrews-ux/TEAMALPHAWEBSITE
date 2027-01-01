const assert = require('node:assert/strict');
const test = require('node:test');
const { fixture } = require('../integration/supportFixture.cjs');

test('only a current owner can give, revise or withdraw permission for a verified studio review', async t => {
  const f = await fixture(t);
  const studio = await f.studio('Fictional Amber', 'Orla');
  const other = await f.studio('Fictional Fern', 'Mika');
  const { Workspace, Account, Membership } = require('../saas/models');
  const { workspaceId, accountId } = studio.scope;
  const path = 'workspaces/' + workspaceId + '/feedback';
  const token = studio.session.token;
  const read = () => f.api(path, token);
  const write = (body, status) => f.api(path, token, 'PUT', body, status);
  const withdraw = (revision, status) => f.api(path, token, 'DELETE', { revision }, status);
  const privateEntry = { revision: 0, message: '  Fictional comment about a workflow  ', rating: 2,
    publicSharing: false, caseStudyContact: false };
  const share = { ...privateEntry, publicSharing: true };
  async function platform(route, credential, body, status = 200) {
    const response = await fetch(f.base + '/api/platform/' + route, {
      method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json',
        ...(credential && { Authorization: 'Bearer ' + credential }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    const data = await response.json();
    assert.equal(response.status, status, route + ' ' + data.msg);
    assert.match(response.headers.get('cache-control'), /no-store/);
    return data;
  }
  const operator = (await platform('complete', null, await f.platformProof())).token;
  const queue = async () => (await platform('feedback', operator)).entries;
  const review = (revision, decision, status) => platform('feedback/' + workspaceId, operator, { revision, decision }, status);

  await f.api(path, null, 'GET', undefined, 401);
  for (const method of ['GET', 'PUT', 'DELETE'])
    await f.api(path, other.session.token, method, method === 'GET' ? undefined : share, 403);
  await platform('feedback', token, null, 401);
  assert.deepEqual(await read(), { revision: 0, feedback: null });
  for (const patch of [{ rating: 0 }, { rating: 2.1 }, { rating: 6 }, { rating: '5' }, { message: '  ' },
    { message: 'x'.repeat(1001) }, { message: { $ne: 'x' } }, { status: 'approved' }, { accountId },
    { publicSharing: 'true' }, { caseStudyContact: undefined }, { revision: -1 }])
    await write({ ...privateEntry, ...patch }, 400);
  const saved = await write(privateEntry);
  assert.equal(saved.revision, 1);
  assert.equal(saved.feedback.status, 'private');
  assert.equal(saved.feedback.publicSharing, false);
  assert.equal(saved.feedback.caseStudyContact, false);
  assert.equal(saved.feedback.message, privateEntry.message.trim());
  assert.deepEqual(saved, await read());
  assert.deepEqual(await queue(), []);
  assert.equal((await Workspace.findById(workspaceId).lean()).ownerFeedback, undefined);
  assert.doesNotMatch(JSON.stringify(await f.api('workspace', token)), /Fictional comment|ownerFeedback/);
  await review(1, 'approved', 409);
  const contactOnly = await write({ ...privateEntry, revision: 1, caseStudyContact: true });
  assert.equal(contactOnly.feedback.status, 'private');
  assert.equal(contactOnly.feedback.caseStudyContact, true);
  assert.deepEqual(await queue(), []);
  const submitted = await write({ ...share, revision: 2 });
  assert.equal(submitted.feedback.status, 'pending');
  assert.equal(submitted.feedback.caseStudyContact, false);
  const [entry] = await queue();
  assert.equal(entry.message, privateEntry.message.trim());
  assert.deepEqual(Object.keys(entry).sort(), ['id', 'message', 'rating', 'revision', 'submittedAt']);
  await review(3, 'publish', 400);
  await review(3, 'approved');
  await review(3, 'declined', 409);
  assert.equal((await read()).feedback.status, 'approved');
  assert.deepEqual(await queue(), []);
  const edited = await write({ ...share, message: 'Different feedback', revision: 3 });
  assert.equal(edited.feedback.status, 'pending');
  await review(3, 'approved', 409);
  await review(4, 'declined');
  assert.equal((await read()).feedback.status, 'declined');
  const both = await write({ ...share, caseStudyContact: true, revision: 4 });
  assert.equal(both.feedback.publicSharing, true);
  assert.equal(both.feedback.caseStudyContact, true);
  await Membership.updateOne(studio.scope, { $set: { role: 'admin' } });
  await f.api(path, token, 'GET', undefined, 403);
  await withdraw(5, 403);
  await Membership.updateOne(studio.scope, { $set: { role: 'owner' } });
  await Account.updateOne({ _id: accountId }, { $set: { frozen: true } });
  await write({ ...privateEntry, revision: 5 }, 403);
  await withdraw(4, 409);
  assert.deepEqual(await withdraw(5), { revision: 6, feedback: null });
  assert.deepEqual(await queue(), []);
  assert.equal((await Workspace.findById(workspaceId).select('+ownerFeedback').lean()).ownerFeedback, undefined);
  await review(5, 'approved', 409);
  await Account.updateOne({ _id: accountId }, { $set: { frozen: false } });
  await write({ ...share, revision: 5 }, 409);
  await write(share, 409);
  assert.deepEqual(await read(), { revision: 6, feedback: null });
});
