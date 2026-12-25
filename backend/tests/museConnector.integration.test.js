'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const express = require('express');
const mongoose = require('mongoose');

test(
  'Muse exercises every action in two isolated studios with a simulated transport',
  {
    skip: !process.env.STUDIO_AUDIT_MONGO_PORT && 'Requires a disposable local Mongo replica set',
  },
  async (t) => {
    const port = Number(process.env.STUDIO_AUDIT_MONGO_PORT);
    assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
    Object.assign(process.env, {
      SAAS_ENABLED: 'true',
      JWT_SECRET: randomUUID() + randomUUID(),
      VAULT_SECRET: randomUUID() + randomUUID(),
      API_PUBLIC_URL: 'https://api.example.test',
      FRONTEND_URL: 'https://studio.example.test',
      SAAS_DOCUMENT_SMTP_HOST: 'mail.example.test',
      SAAS_DOCUMENT_SMTP_USER: 'test',
      SAAS_DOCUMENT_SMTP_PASS: 'stub',
      SAAS_DOCUMENT_SMTP_FROM: 'studio@example.test',
    });
    const deliveries = [];
    t.mock.method(require('nodemailer'), 'createTransport', () => ({
      async sendMail(item) {
        deliveries.push(item);
        return { accepted: [item.to], messageId: 'fake' };
      },
      close() {},
    }));
    const api = '/api/muse/v1',
      mgmt = '/api/integrations/muse';
    require('../saas/tenantModels').installTenantModels();
    const gate = require('../services/studioArchiveGate');
    gate.installWriteFence(mongoose);
    const service = require('../saas/service'),
      models = require('../saas/models');
    const { runInWorkspace } = require('../saas/tenantContext');
    const app = express();
    app.use(express.json());
    const { api: router, management } = require('../routes/museRoutes').createMuseRoutes();
    app.use(api, router);
    app.use('/api', require('../saas/access').createWorkspaceMiddleware(), gate.middleware());
    app.use(mgmt, management);
    app.use('/api/leads', require('../routes/leadroutes'));
    const registry = 'audit_muse_' + randomUUID().replaceAll('-', '');
    await mongoose.connect('mongodb://127.0.0.1:' + port + '/' + registry, {
      directConnection: true,
      serverSelectionTimeoutMS: 4000,
    });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
      await new Promise((resolve) => server.close(resolve));
      try {
        assert.equal(mongoose.connection.name, registry);
        for (const studio of await models.Workspace.find()) {
          assert.equal(studio.databaseName, 'studio_' + studio._id);
          await mongoose.connection.useDb(studio.databaseName, { useCache: true }).dropDatabase();
        }
        await mongoose.connection.dropDatabase();
      } finally {
        await mongoose.disconnect();
      }
    });
    await Promise.all(Object.values(models).map((m) => m.init()));
    const acct = await models.Account.create({
      firstName: 'Mira',
      lastName: 'Shah',
      email: 'owner@example.test',
      passwordHash: 'x',
    });
    async function workspace(name) {
      const { workspace, membership } = await service.provisionWorkspace(acct, name);
      const enabled = await models.Workspace.findByIdAndUpdate(
        workspace._id,
        { $set: { planId: 'scale' }, $unset: { setupStep: 1 } },
        { returnDocument: 'after' },
      );
      const { token } = await service.issueSession(acct, enabled, membership, { headers: {} });
      return { ws: enabled, token, membership };
    }
    const { ws, token } = await workspace('Local studio');
    const other = await workspace('Second studio');
    process.env.SAAS_DOCUMENT_SMTP_WORKSPACE_ID = String(ws._id);
    const crew = await runInWorkspace(ws, () =>
      gate.withShared(() =>
        require('../models/Photographer').create({ name: 'Photographer', email: 'crew@example.test' }),
      ),
    );
    const base = 'http://127.0.0.1:' + server.address().port;
    const call = async (path, method, body, key, expected = 200) => {
      const res = await fetch(base + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
        ...(body && { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(8000),
      });
      const json = await res.json();
      assert.equal(res.status, expected, method + ' ' + path + ' ' + (json.error || json.msg || ''));
      if (res.ok) assert.equal(res.headers.get('cache-control'), 'no-store');
      return json;
    };
    const spec = await call(api + '/openapi.json', 'GET');
    assert.deepEqual(await call(api + '/studio-x-os.json', 'GET'), spec);
    const exercised = new Set();
    const owner = (method, body, expected) => call(mgmt, method, body, token, expected);
    const check = await owner('GET');
    assert.equal(check.emailReady, true);
    assert.equal(check.connection, null);
    let { key } = await owner('POST', { mode: 'read' });
    const act = (name, input = {}, expected = 200) => {
      exercised.add('/tools/' + name);
      return call(api + '/tools/' + name, 'POST', input, key, expected);
    };
    const write = (name, input, expected = 200) => act(name, { requestId: randomUUID(), ...input }, expected);
    assert.equal((await owner('GET')).connection.verifiedAt, null);
    await act('check_connection', { workspaceId: String(other.ws._id) }, 400);
    await call(api + '/tools/check_connection', 'POST', {}, token, 401);
    const verified = await act('check_connection');
    assert.equal(verified.status, 'completed');
    assert.deepEqual(Object.keys(verified.result).sort(), ['access', 'emailRequestsEnabled', 'expiresAt', 'verifiedAt']);
    assert.equal(verified.result.access, 'read');
    assert.equal(verified.result.emailRequestsEnabled, false);
    assert.ok(Date.parse(verified.result.verifiedAt));
    assert.equal((await owner('GET')).connection.verifiedAt, verified.result.verifiedAt);
    await act('list_leads');
    await write('create_lead', { name: 'Hi', email: 'client@example.test' }, 403);
    await call('/api/leads', 'GET', null, key, 401);
    assert.equal((await owner('GET')).key, undefined);
    await call(mgmt, 'POST', { mode: 'send' }, other.token, 409);
    const readKey = key;
    ({ key } = await owner('POST', { mode: 'write' }));
    await call(api + '/tools/check_connection', 'POST', {}, readKey, 401);
    assert.equal((await owner('GET')).connection.verifiedAt, null);
    await call(api + '/tools/list_leads', 'POST', {}, readKey, 401);
    await write('send_invoice', { id: String(crew._id) }, 403);
    const old = key;
    ({ key } = await owner('POST', { mode: 'send' }));
    assert.equal((await act('check_connection')).result.emailRequestsEnabled, true);
    await call(api + '/tools/list_leads', 'POST', {}, old, 401);
    const client = {
      name: 'Alex',
      email: 'alex@example.test',
      eventDate: '2027-12-25',
      eventType: 'Wedding',
      requestId: randomUUID(),
    };
    const pair = await Promise.all([act('create_lead', client), act('create_lead', client)]);
    const rec = pair.find((r) => r.result)?.result;

    assert.ok(rec?.id);
    const leadId = rec.id;
    await act('create_lead', { ...client, name: 'Changed' }, 409);
    const receipt = await act('get_request_status', { requestId: client.requestId });
    assert.equal(receipt.status, 'completed');
    assert.equal(receipt.recordId, leadId);
    await act('update_lead', { leadId, status: 'Meeting', cloudPassword: 'private', requestId: randomUUID() }, 400);
    await write('update_lead', { leadId, status: 'Meeting' });
    assert.equal((await act('get_lead', { leadId })).result.status, 'Meeting');
    assert.equal((await act('list_leads')).result.matched, 1);
    const { key: otherKey } = await call(mgmt, 'POST', { mode: 'read' }, other.token);
    await call(api + '/tools/get_lead', 'POST', { leadId }, otherKey, 404);
    await models.Membership.updateOne({ _id: other.membership._id }, { $set: { role: 'admin' } });
    await call(mgmt, 'GET', null, other.token, 403);
    await call(mgmt, 'POST', { mode: 'write' }, other.token, 403);
    await call(api + '/tools/list_leads', 'POST', {}, otherKey, 401);
    await models.Membership.updateOne({ _id: other.membership._id }, { $set: { role: 'owner' } });
    const link = await write('convert_lead_to_project', { leadId });
    const projectId = link.result.projectId;
    assert.ok(projectId);
    await act('list_contacts');
    const contactId = (await write('create_contact', { firstName: 'Ann', email: 'ann@example.test' })).result.id;
    await act('get_contact', { contactId });
    await write('update_contact', { contactId, city: 'Kolkata' });
    await write('create_project', { contactId, name: 'Sample project' });
    await act('list_projects');
    await act('get_project', { projectId });
    await write('update_project', { projectId, location: 'Kolkata' });
    await write('add_project_note', { projectId, note: 'Confirm timing' });
    const assigneeId = String(crew._id);
    await act('list_crew');
    await write('assign_project_crew', { projectId, assigneeId });
    const taskId = (await write('create_task', { title: 'Review the brief', leadId, assigneeId })).result.id;
    await write('update_task', { taskId, status: 'completed' });
    await act('list_tasks');
    await act('list_calendar_events');
    await act('get_finance_overview');
    const sample = {
      leadId,
      projectId,
      contactId: link.result.lead.contactId,
      clientName: client.name,
      clientEmail: client.email,
      title: 'Wedding coverage',
      items: [{ title: 'Wedding coverage', quantity: 1, unitPricePaise: 2500000 }],
    };
    for (const type of ['quote', 'invoice']) {
      const created = (await write('create_' + type + '_draft', sample)).result;

      const id = created.id;
      assert.ok(id);
      assert.equal(created.projectId, projectId);
      assert.equal(created.leadId, leadId);
      const current = await act('get_' + type, { id });
      assert.equal(current.result.title, sample.title);
      await act('list_' + type + 's');
      const decision = (reqId, d, expect = 200) =>
        call(mgmt + '/requests/' + reqId + '/' + d, 'POST', {}, token, expect);
      const send = 'send_' + type;
      const reqId = randomUUID();
      await act(send, { id, requestId: reqId }, 202);
      const find = async () =>
        (await owner('GET')).requests.find((r) => r.status === 'pending' && r.summary.documentId === id);
      const pending = await find();
      assert.ok(pending);
      const control = type === 'quote' ? { revision: created.revision } : { editVersion: created.editVersion };
      await write('update_' + type + '_draft', { id, ...control, terms: 'Approval required.' });
      await decision(pending.id, 'approve', 409);
      assert.equal((await act('get_request_status', { requestId: reqId })).status, 'expired');
      await write(send, { id }, 202);
      await decision((await find()).id, 'reject');
      assert.equal(deliveries.length, type === 'quote' ? 0 : 1);
      const approval = randomUUID();
      await act(send, { id, requestId: approval }, 202);
      const request = await find();
      assert.equal(request.summary.amount, 25000);
      assert.ok(request.summary.subject);
      assert.ok(request.summary.message);
      assert.equal(request.summary.recipient, client.email);
      assert.equal(request.summary.sender, process.env.SAAS_DOCUMENT_SMTP_FROM);
      assert.match(request.summary.terms, /Approval required/);
      await call(mgmt + '/requests/' + request.id + '/approve', 'POST', {}, key, 401);
      const oldLength = deliveries.length;
      const ok = await decision(request.id, 'approve');
      assert.equal(ok.status, 'sent');
      assert.equal(deliveries.length, oldLength + 1);
      assert.equal(deliveries.at(-1).to, client.email);
      assert.equal(deliveries.at(-1).subject, request.summary.subject);
      assert.ok(deliveries.at(-1).text.startsWith(request.summary.message));
      await decision(request.id, 'approve', 409);
      assert.equal((await act('get_request_status', { requestId: approval })).status, 'sent');
      assert.equal((await act(send, { id, requestId: approval })).status, 'sent');
    }
    assert.deepEqual([...exercised].sort(), Object.keys(spec.paths).sort());
    assert.equal(deliveries.length, 2);
    await models.Workspace.updateOne({ _id: ws._id }, { $set: { planId: 'starter' } });
    await act('get_finance_overview', {}, 403);
    await models.Account.updateOne({ _id: acct._id }, { $set: { frozen: true } });
    await act('check_connection', {}, 401);
    await act('list_leads', {}, 401);
    await models.Account.updateOne({ _id: acct._id }, { $set: { frozen: false } });
    await models.Workspace.updateOne({ _id: ws._id }, { $set: { subscriptionStatus: 'expired' } });
    assert.equal((await act('check_connection')).result.emailRequestsEnabled, false);
    await write('create_task', { title: 'Blocked' }, 402);
    await owner('DELETE');
    await act('check_connection', {}, 401);
    await act('list_leads', {}, 401);
    await call(api + '/tools/list_leads', 'POST', {}, otherKey);
    await models.Account.updateOne({ _id: acct._id }, { $inc: { credentialVersion: 1 } });
    await call(api + '/tools/list_leads', 'POST', {}, otherKey, 401);
  },
);
