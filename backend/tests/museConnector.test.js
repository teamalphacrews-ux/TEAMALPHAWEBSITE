'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const { catalog, specification, publicBase } = require('../services/muse/catalog');
const { createMuseRoutes } = require('../routes/museRoutes');
const { createConnector, effectiveStatus } = require('../services/muse/connector');
const { allowed } = require('../services/muse/bridge');
const env = { API_PUBLIC_URL: 'https://api.example.test', SAAS_ENABLED: 'true' };
const entries = catalog();

test('public Muse spec is derived from the validated catalog and only a configured HTTPS origin', () => {
  for (const address of [undefined, 'http://example.test', 'https://user@api.example.test', 'https://example.test/api?x=1'])
    assert.equal(publicBase({ API_PUBLIC_URL: address }), null);
  const spec = specification(entries, publicBase(env));
  assert.equal(spec.servers[0].url, 'https://api.example.test/api/muse/v1');
  assert.equal(Object.keys(spec.paths).length, entries.size);
  assert.deepEqual(spec.security, [{ studioKey: [] }]);
  for (const tool of entries.values()) {
    const { post } = spec.paths['/tools/' + tool.name];
    assert.equal(post.operationId, tool.name);
    assert.equal(post.requestBody.content['application/json'].schema, tool.schema);
    assert.equal(tool.schema.additionalProperties, false);
    if (tool.access !== 'read') assert.ok(tool.schema.required.includes('requestId'));
  }
  assert.equal(entries.get('send_quote').valid({ id: 'a'.repeat(24), requestId: 'request-1', approved: true }), false);
  assert.equal(entries.get('send_invoice').valid({ id: 'a'.repeat(24), requestId: 'request-2', recipient: 'x' }), false);
  assert.equal(entries.get('create_lead').valid({ name: 'A', email: 'x@example.test', requestId: 'short' }), false);
  assert.equal(entries.get('list_leads').valid({ workspaceId: 'a'.repeat(24) }), false);
});

test('delegated routes never provide a generic native client or owner approval', () => {
  const read = entries.get('list_leads'), write = entries.get('update_lead'), send = entries.get('send_quote');
  for (const tool of [read, write, send]) {
    for (const path of ['/api/studio/security', '/api/saas/workspace/reset', '/api/integrations/muse',
      '/api/integrations/muse/requests/' + 'a'.repeat(32) + '/approve', '/api/calendar/sync-now',
      '/api/leads/extra', '/api/leads?override=1', '/api/studio/quotations/' + 'a'.repeat(24) + '/share'])
      for (const method of ['GET', 'POST', 'DELETE', 'PATCH', 'PUT'])
        assert.equal(allowed(tool, { method, path }), false);
  }
  assert.equal(allowed(write, send.route({ id: 'a'.repeat(24) }, 'b'.repeat(32))), false);
  assert.equal(allowed(send, entries.get('send_invoice').route({ id: 'a'.repeat(24) }, 'b'.repeat(32))), false);
});

test('expiry and interrupted deliveries never become success or retryable approvals', () => {
  assert.equal(effectiveStatus({ status: 'pending', expiresAt: new Date(100) }, 99), 'pending');
  assert.equal(effectiveStatus({ status: 'pending', expiresAt: new Date(100) }, 100), 'expired');
  assert.equal(effectiveStatus({ status: 'processing', updatedAt: new Date(0) }, 600000), 'unknown');
  assert.equal(effectiveStatus({ status: 'sent', expiresAt: new Date(100) }, 9999), 'sent');
});

test('Muse endpoints reject conflicting credentials and query strings, cap calls and hide diagnostics', async t => {
  let invoked = 0;
  const models = { MuseGrant: { findOneAndUpdate() { return { lean() { return { calls: 61 }; } }; } } };
  const limited = createConnector({ entries, env, models, bridge: () => assert.fail('must never dispatch') });
  const service = { invoke(req, tool) {
    invoked++;
    if (invoked === 1) return limited.invoke(req, tool);
    throw new Error('private database diagnostics');
  } };
  const app = express();
  app.use(express.json());
  app.use('/api/muse/v1', createMuseRoutes({ entries, env, service }).api);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/api/muse/v1';
  const post = (path, headers = {}, body = '{}') => fetch(endpoint + '/tools/' + path, {
    method: 'POST', headers: { authorization: 'Bearer sxm_' + 'a'.repeat(43), 'content-type': 'application/json', ...headers }, body,
  });
  const spec = await fetch(endpoint + '/openapi.json', { headers: { 'x-forwarded-host': 'wrong.example.test' } });
  const published = await spec.json();
  assert.equal(published.servers[0].url, publicBase(env));
  const download = await fetch(endpoint + '/studio-x-os.json');
  assert.match(download.headers.get('content-disposition'), /^attachment; filename="studio-x-os.json"$/);
  assert.match(download.headers.get('content-type'), /^application\/json/);
  assert.deepEqual(await download.json(), published);
  assert.doesNotMatch(JSON.stringify(published), /sxm_|\/api\/integrations\/muse|\/approve/);
  assert.equal((await fetch(endpoint + '/studio-x-os.json?key=no')).status, 400);
  assert.equal((await post('list_leads?key=oops')).status, 400);
  assert.equal((await post('list_leads', { 'x-auth-token': 'browser' })).status, 401);
  assert.equal((await post('list_leads', {}, '{"__proto__":{"approved":true}}')).status, 400);
  assert.equal((await post('approve')).status, 404);
  assert.equal(invoked, 0);
  const limit = await post('list_leads');
  assert.equal(limit.status, 429);
  assert.equal(limit.headers.get('retry-after'), '60');
  const failed = await post('list_leads');
  assert.equal(failed.status, 503);
  assert.doesNotMatch(await failed.text(), /diagnostics/);
});
