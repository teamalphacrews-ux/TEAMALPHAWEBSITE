const assert = require('node:assert/strict');
const test = require('node:test');
const { fixture } = require('../integration/supportFixture.cjs');

test('anonymous studio stories require explicit consent, review, publication and continuing ownership', async t => {
  const f = await fixture(t);
  const { Workspace, Account, Membership } = require('../saas/models');
  const { session, scope } = await f.studio('Fictional Willow', 'Ena');
  const id = scope.workspaceId, token = session.token;
  const path = 'workspaces/' + id + '/feedback';
  const write = (fields, status) => f.api(path, token, 'PUT', fields, status);
  const fields = { rating: 2, message: 'Fictional feedback', publicSharing: true, caseStudyContact: false, revision: 0 };
  const content = { challenge: 'Missing details', change: 'Used a brief', outcome: 'Fewer calls' };
  const story = { ...content, share: true };
  const feed = async () => {
    const response = await fetch(f.base + '/api/saas/studio-stories');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /no-store/);
    return (await response.json()).entries;
  };
  async function action(route, credential, body, status = 200) {
    const response = await fetch(f.base + '/api/platform/' + route, {
      method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json',
        ...(credential && { Authorization: 'Bearer ' + credential }) }, ...(body && { body: JSON.stringify(body) }),
    });
    const data = await response.json();
    assert.equal(response.status, status, route + ' ' + data.msg);
    return data;
  }
  const operator = (await action('complete', null, await f.platformProof())).token;
  const approve = revision => action('feedback/' + id, operator, { revision, decision: 'approved' });
  const route = 'feedback/' + id + '/publication';
  const publish = (revision, version, show, status) => action(route, operator, { revision, version, publish: show }, status);
  for (const bad of [{ story: content }, { story, publicSharing: false, caseStudyContact: true },
    { story: { ...story, extra: 1 } }, { story: { ...story, change: '' } }, { story: { ...story, share: false } },
    { story: { ...story, outcome: 'x'.repeat(321) } }])
    await write({ ...fields, ...bad }, 400);
  await write({ ...fields, story });
  assert.deepEqual((await action('feedback',operator)).entries[0].story, content);
  await approve(1);
  assert.deepEqual(await feed(), []);
  await publish(1,0,true,409);
  process.env.SAAS_PUBLIC_STUDIO_STORIES = 'true';
  t.after(() => { delete process.env.SAAS_PUBLIC_STUDIO_STORIES; });
  assert.deepEqual(await feed(), []);
  const item = (await action('feedback?status=approved',operator)).entries[0];
  assert.equal(item.version,0);
  assert.equal(item.published,false);
  await action(route,token,{ revision: 1, version: 0, publish: true },401);
  await publish(1,0,true);
  const visible = [{ rating: 2, message: fields.message, story: content }];
  assert.deepEqual(await feed(),visible);
  assert.equal((await f.api(path,token)).feedback.published,true);
  await Account.updateOne({ _id:scope.accountId },{ $set:{ frozen:true } });
  assert.deepEqual(await feed(),[]);
  await Account.updateOne({ _id:scope.accountId },{ $set:{ frozen:false } });
  await Membership.updateOne(scope,{ $set:{ role:'staff' } });
  assert.deepEqual(await feed(),[]);
  await Membership.updateOne(scope,{ $set:{ role:'owner' } });
  assert.deepEqual(await feed(),visible);
  await publish(1,1,false);
  await publish(1,0,true,409);
  assert.deepEqual(await feed(),[]);
  await publish(1,2,true);
  await write({ ...fields,revision:1 });
  assert.deepEqual(await feed(),[]);
  await publish(1,3,false,409);
  await publish(2,0,true,409);
  await approve(2);
  await publish(2,0,true);
  assert.deepEqual(await feed(),[{ rating: 2, message: fields.message }]);
  await f.api(path,token,'DELETE',{revision:2});
  assert.deepEqual(await feed(),[]);
  assert.equal((await Workspace.findById(id).select('+ownerFeedback').lean()).ownerFeedback,undefined);
});
