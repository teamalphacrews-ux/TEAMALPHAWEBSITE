const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');

const { startRegistry } = require('./platformRegistry');
test('contract templates, immutable publication and email signing through the real Smart Link routes', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires disposable localhost MongoDB replica set',
}, async t => {
  await startRegistry(t);
  const random = () => randomBytes(32).toString('hex');
  Object.assign(process.env, { NODE_ENV: 'test', SAAS_ENABLED: 'true', JWT_SECRET: random() });
  const mongoose = require('mongoose'), express = require('express');
  require('../saas/tenantModels').installTenantModels(mongoose);
  const gate = require('../services/studioArchiveGate');
  gate.installWriteFence(mongoose);
  const { Account, Workspace } = require('../saas/models');
  const { provisionWorkspace, issueSession } = require('../saas/service');
  const { runInWorkspace } = require('../saas/tenantContext');
  const { createShareToken, createPublicWorkspaceMiddleware } = require('../saas/publicTokens');
  const { tokenHash } = require('../utils/quoteLifecycle');
  const Quote = require('../models/Quotation'), Contact = require('../models/StudioContact');
  const Project = require('../models/StudioProject'), Document = require('../models/ContactDocument');
  const mail = require('../services/studioMailer');
  const emails = [];
  let ready = false, accept = true;
  t.mock.method(mail, 'mailerReady', () => ready);
  t.mock.method(mail, 'sendStudioMail', async message => {
    emails.push(message);
    return { accepted: accept };
  });
  const app = express();
  app.use(express.json());
  app.use('/api', require('../saas/access').createWorkspaceMiddleware(), createPublicWorkspaceMiddleware(), gate.middleware());
  app.use('/api', require('../routes/contactRoutes'));
  app.use('/api/quotes', require('../routes/publicQuoteRoutes'));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const api = async (path, { token, body, status = 200, method = body ? 'POST' : 'GET' } = {}) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    });
    const data = await response.json();
    assert.equal(response.status, status, path.split('/').at(-1) + ' ' + (data.error || data.msg || response.status));
    return data;
  };
  async function studio(name) {
    const account = await Account.create({ email: name + '@example.test', firstName: name, passwordHash: random() });
    const { workspace, membership } = await provisionWorkspace(account, name);
    assert.equal(workspace.databaseName, 'studio_' + workspace._id);
    await Workspace.updateOne({ _id: workspace._id }, { $unset: { setupStep: 1 } });
    const { token } = await issueSession(account, workspace, membership, {});
    const scoped = fn => runInWorkspace(workspace, () => gate.withShared(fn));
    return scoped(async () => {
      const contact = await Contact.create({ firstName: 'Alex', email: 'alex@example.test' });
      const project = await Project.create({ contactId: contact._id, name: 'Test wedding' });
      const share = createShareToken();
      const quote = await Quote.create({ clientName: 'Alex', contactId: contact._id, studioProjectId: project._id,
        email: contact.email, status: 'Accepted', title: 'Wedding', shareTokenHash: tokenHash(share) });
      return { token, scoped, share, recipient: contact.email, contactId: contact.id, studioProjectId: project.id, quoteId: quote.id };
    });
  }
  const a = await studio('TestOne'), b = await studio('TestTwo');
  const templates = 'contact-documents/contracts/templates';
  const publish = 'contact-documents/contracts/publish';
  const publicPath = 'quotes/' + a.share;
  const { token, contactId, studioProjectId, quoteId, recipient } = a;
  const text = { title: 'Wedding agreement', content: 'One album and one film.' };
  const body = { ...text, contactId, studioProjectId, quoteId, confirm: true, recipient };
  const tpl = await api(templates, { token, body: text });
  assert.equal((await api(templates, {token})).templates[0].content, text.content);
  assert.deepEqual((await api(templates, {token:b.token})).templates, []);
  await api(templates + '/' + tpl._id, { token, method: 'DELETE' });
  await api(publish, { body, token, status: 409 });
  ready = true;
  await api(publish, { body, token:b.token, status: 409 });
  await api(publish, { body: {...body, recipient:'someone@example.test'}, token, status:409 });
  const draft = await api('contact-documents', {token, body:{...body,type:'Contract'}, status:201});
  assert.equal((await api(publicPath + '/project')).agreement, undefined);
  await api(publish, { token, body:{...body,draftId:draft._id,updatedAt:{$ne:null}},status:409 });
  const d = await api(publish, { token, body:{...body,draftId:draft._id,updatedAt:draft.updatedAt} });
  assert.equal(d.status, 'Pending');
  assert.equal(d.agreement.version, 1);
  assert.equal((await api(publicPath + '/project')).agreement.content, text.content);
  assert.equal((await api('quotes/' + b.share + '/project')).agreement, undefined);
  await api('contact-documents/' + d._id, { token, method:'PATCH', body:{content:'replacement'},status:404 });
  await api(publish, { body, token, status:409 });
  const withdraw = id => 'contact-documents/contracts/' + id + '/withdraw';
  await api(withdraw(d._id), { token,body:{confirm:true,digest:d.agreement.digest} });
  assert.equal((await api(publicPath + '/project')).agreement, null);
  const latest = await api(publish, { body:{...body,content:'Updated terms'}, token });
  const {digest} = latest.agreement;
  assert.equal(latest.agreement.version, 2);
  const code = (status = 200, extra = {}) => api(publicPath + '/contract/code', {body:{digest, ...extra},status});
  const sign = (code, status = 200, extra = {}) => api(publicPath + '/contract/sign', {
    status, body:{ code,digest,name:'Alex',consent:true,...extra },
  });
  const last = () => emails.at(-1).text.split('\n\n')[1];
  await code(409, { digest:d.agreement.digest });
  assert.equal(emails.length, 0);
  const advance = () => a.scoped(() => Document.updateOne({ _id:latest._id }, { $set:{ 'signingSecret.requestedAt':new Date(0) } }));
  accept = false;
  await code(503);
  await sign(last(),400);
  await advance();
  accept = true;
  await code(200,{to:'injected@example.test'});
  assert.equal(emails.at(-1).to, recipient);
  await code(429);
  const view = await api(publicPath + '/project');
  assert.ok(!JSON.stringify(view).includes(recipient));
  assert.ok(!JSON.stringify(view).includes('signingSecret'));
  const internal = await api('contacts/' + contactId,{ token });
  assert.ok(!JSON.stringify(internal).includes('signingSecret'));
  const challengeRow = await a.scoped(() => Document.findById(latest._id).select('+signingSecret').lean());
  assert.ok(challengeRow.signingSecret.hash);
  assert.equal(require('../services/studioRecovery').safeValue(challengeRow).signingSecret, undefined);
  const wrong = last() === '000000' ? '111111' : '000000';
  for (let i=0;i<5;i++) await sign(wrong,400);
  await sign(last(),400);
  await advance();
  await code();
  await a.scoped(() => Document.updateOne({ _id:latest._id }, { $set:{ 'signingSecret.expiresAt':new Date(0) } }));
  await sign(last(),400);
  await advance();
  await code();
  await advance();
  await code(429);
  await sign(last(),400,{ consent:false });
  await sign(last(),409,{ digest:d.agreement.digest });
  await sign(last());
  await sign(last(),409);
  await api(withdraw(latest._id), {token,body:{confirm:true,digest},status:409});
  const signed = (await api(publicPath + '/project')).agreement;
  assert.equal(signed.signedBy,'Alex');
  assert.equal(signed.status,'Signed');
  assert.equal(signed.digest,digest);
  assert.equal(signed.consent,latest.agreement.consent);
  assert.equal(signed.verifiedEmail,undefined);
  const receipt = await a.scoped(() => Document.findById(latest._id).select('+signingSecret').lean());
  assert.equal(receipt.agreement.verifiedEmail, recipient);
  assert.equal(receipt.signingSecret,undefined);
  await a.scoped(() => Quote.updateOne({ _id:quoteId }, { $set:{linkRevokedAt:new Date()} }));
  await code(404);
  assert.equal(emails.length, 4);
});
