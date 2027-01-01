const test = require('node:test');
const assert = require('node:assert/strict');
const { Resolver } = require('node:dns/promises');
const { fixture } = require('../integration/supportFixture.cjs');

test('only an active owner can check a dedicated domain and DNS proof never changes a trusted origin', async t => {
  const f = await fixture(t);
  const { Workspace, Membership } = require('../saas/models');
  const a = await f.studio('Fictional Ruby', 'Ria');
  const b = await f.studio('Fictional Jade', 'Jai');
  const token = a.session.token, id = a.scope.workspaceId;
  const path = 'workspaces/' + id + '/client-domain';
  const check = path + '/verify';
  const host = 'clients.fictional.test';
  let answers = [], calls = 0;
  t.mock.method(Resolver.prototype, 'resolveTxt', async name => {
    assert.equal(name, '_studio-x-os.' + host + '.');
    calls++;
    return answers;
  });
  const read = () => f.api(path, token);
  const start = (candidate, status = 200) => f.api(path, token, 'POST', { host: candidate }, status);
  const post = (value, status = 200) => f.api(check, token, 'POST', { value }, status);
  const clear = (value, status = 200) => f.api(path, token, 'DELETE', { value }, status);
  const elapsed = () => Workspace.updateOne({ _id: id }, { $unset: { portalLastLookup: 1 } });
  async function platform(route, credential, body, status = 200) {
    const response = await fetch(f.base + '/api/platform/' + route, {
      method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json',
        ...(credential && { Authorization: 'Bearer ' + credential }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    assert.equal(response.status, status);
    assert.match(response.headers.get('cache-control'), /no-store/);
    return response.json();
  }
  const operator = (await platform('complete', null, await f.platformProof())).token;
  const list = async () => (await platform('client-domains', operator)).entries;
  await platform('client-domains', token, null, 401);
  await f.api(path, null, 'GET', undefined, 401);
  await f.api(path, b.session.token, 'POST', { host }, 403);
  assert.deepEqual(await read(), { active: null, challenge: null });
  for (const bad of ['admin.studioxos.com','localhost','127.0.0.1','app.local','https://site.test','foo.test/path','a@site.test','*.test','a..test',{}])
    await start(bad, 400);
  const { challenge } = await start(host.toUpperCase());
  assert.equal(challenge.host, host);
  const { value } = challenge;
  assert.match(value, /^studio-x-os=[a-f0-9]{48}$/);
  assert.equal(calls, 0);
  assert.deepEqual(await list(), []);
  assert.equal((await Workspace.findById(id).lean()).portalChallenge, undefined);
  assert.doesNotMatch(JSON.stringify(await f.api('workspace',token)), /portalChallenge|clients.fictional/);
  await start(host, 409);
  await post('studio-x-os=' + '0'.repeat(48), 409);
  await f.api(check, b.session.token, 'POST', { value }, 403);
  assert.equal(calls, 0);
  answers = [[value + 'x']];
  await post(value, 422);
  await post(value, 429);
  assert.equal(calls, 1);
  await elapsed();
  answers = [[value.slice(0,10), value.slice(10)]];
  const result = await post(value);
  assert.ok(result.challenge.verifiedAt);
  assert.equal(result.active, null);
  assert.deepEqual(await read(), result);
  const verified = await list();
  assert.equal(verified.length, 1);
  assert.equal(verified[0].value, value);
  assert.equal(verified[0].id, String(id));
  await Membership.updateOne(a.scope, { $set: { role: 'admin' } });
  await f.api(path,token,'GET',undefined,403);
  await Membership.updateOne(a.scope, { $set: { role: 'owner' } });
  await clear(value);
  assert.deepEqual(await list(), []);
  const next = (await start(host)).challenge;
  assert.notEqual(next.value, value);
  await post(value,409);
  await post(next.value,429);
  await clear(value,409);
  await Workspace.updateOne({ _id: id }, { $set: { 'portalChallenge.expiresAt': new Date(0) } });
  assert.equal((await read()).challenge, null);
  await post(next.value,409);
  await start(host);
  assert.equal(calls, 2);
});
