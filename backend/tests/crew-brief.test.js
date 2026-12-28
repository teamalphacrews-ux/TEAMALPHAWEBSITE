const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { fixture } = require('../integration/supportFixture.cjs');

test('freelancer links share a reviewed call sheet only, with expiry, revocation and no cross-tenant access', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires a local mongod for the disposable fixture',
}, async t => {
  const f = await fixture(t, ({app}) => {
    app.use('/api', require('../saas/publicTokens').createPublicWorkspaceMiddleware());
    app.use('/api/quotes', express.json(), require('../services/studioArchiveGate').middleware(), require('../routes/publicQuoteRoutes'));
  });
  const { Workspace, Membership } = require('../saas/models');
  const Contact = require('../models/StudioContact');
  const Project = require('../models/StudioProject');
  const a = await f.studio('Sample one','Arun'), b = await f.studio('Sample two','Reema');
  const scope = await Workspace.findById(a.scope.workspaceId);
  const scoped = fn => require('../saas/tenantContext').runInWorkspace(scope, () =>
    require('../services/studioArchiveGate').withShared(fn));
  const project = await scoped(async () => {
    const contact = await Contact.create({ firstName:'Private', email:'private@example.test' });
    return Project.create({ contactId:contact._id, name:'Private wedding', status:'Booked',
      location:'Private location', notes:[{body:'Private client and payment details'}] });
  });
  const adminPath = '/api/studio-projects/' + project.id + '/crew-brief';
  const { token } = a.session;
  const call = async (path, status, auth, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(f.base + path, {
      method, headers:{'Content-Type':'application/json',...(auth && {Authorization:'Bearer ' + auth})},
      body:JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status,status, data.error || data.msg || 'Unexpected response');
    if (status === 200 && path.endsWith('/crew-brief')) assert.equal(response.headers.get('cache-control'),'no-store');
    return data;
  };
  const admin = (status, body, method) => call(adminPath,status,token,body,method);
  const guest = ({fragment}, status=200) => {
    const [id,selector,proof] = fragment.split('.');
    return call('/api/quotes/' + id + '.' + selector + '/crew-brief',status,null,{proof});
  };
  const draft = {title:'Outdoor ceremony',timing:'Saturday at 9 am',place:'Main gate',duties:'Photograph the procession.'};
  const publish = {...draft, projectVersion:project.updatedAt.toISOString(), days:3, confirm:true, notes:'Private',sessionToken:'Private'};
  await call(adminPath,401,null);
  await admin(403,publish);
  await Workspace.updateMany({_id:{$in:[a.scope.workspaceId,b.scope.workspaceId]}},{$set:{planId:'studio'}});
  await Membership.updateOne(a.scope,{$set:{role:'staff'}});
  await admin(403);
  await admin(403,publish);
  await Membership.updateOne(a.scope,{$set:{role:'owner'}});
  await call(adminPath,409,b.session.token,publish);
  await admin(400,{...publish,confirm:false});
  await admin(400,{...publish,days:30});
  await admin(400,{...publish,place:{$ne:null}});
  await admin(409,{...publish,projectVersion:'2000-01-01'});
  const link = await admin(200,publish);
  await admin(409,publish);
  assert.deepEqual(await guest(link),{...draft,expiresAt:link.sheet.expiresAt});
  assert.deepEqual(await admin(200),{sheet:link.sheet});
  const [id,selector,proof] = link.fragment.split('.');
  const path = '/api/quotes/' + id + '.' + selector;
  await call(path,404,null);
  await call(path + '/project',404,null);
  await call(path + '/crew-brief',404,null,{});
  await call(path + '/crew-brief',404,null,{proof:'0'.repeat(64)});
  await call('/api/quotes/' + b.scope.workspaceId + '.' + selector + '/crew-brief',404,null,{proof});
  const detail = await call('/api/studio-projects/' + project.id,200,token);
  assert.ok(!JSON.stringify(detail).includes('crewBriefSecret'));
  const raw = await scoped(() => Project.findById(project.id).select('+crewBriefSecret').lean());
  assert.ok(!JSON.stringify(raw).includes(proof));
  assert.equal(require('../services/studioRecovery').safeValue(raw).crewBriefSecret,undefined);
  await admin(409,{version:'0'.repeat(24)},'DELETE');
  await admin(200,{version:link.sheet.version},'DELETE');
  await guest(link,404);
  const replacement = await admin(200,publish);
  await guest(link,404);
  await admin(409,{version:link.sheet.version},'DELETE');
  await scoped(() => Project.updateOne({_id:project._id},{$set:{'crewBriefSecret.expiresAt':new Date(0)}},{timestamps:false}));
  await guest(replacement,404);
  const active = await admin(200,publish);
  await Workspace.updateOne({_id:a.scope.workspaceId},{$set:{planId:'starter'}});
  await guest(active,404);
  await Workspace.updateOne({_id:a.scope.workspaceId},{$set:{planId:'studio'}});
  await scoped(() => Project.updateOne({_id:project._id},{$set:{location:'Moved'}}));
  await guest(active,404);
  assert.deepEqual(await admin(200),{sheet:null});
});
