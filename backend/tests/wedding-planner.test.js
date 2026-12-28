const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { fixture } = require('../integration/supportFixture.cjs');

test('the wedding planner separates proposed and approved dates, and honors Smart Link privacy', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Requires disposable MongoDB',
}, async t => {
  const f = await fixture(t, ({ app }) => {
    app.use('/api', require('../saas/publicTokens').createPublicWorkspaceMiddleware());
    app.use('/api/quotes', express.json(), require('../services/studioArchiveGate').middleware(), require('../routes/publicQuoteRoutes'));
  });
  const { Workspace, Membership } = require('../saas/models');
  const Contact = require('../models/StudioContact'), Project = require('../models/StudioProject');
  const Quote = require('../models/Quotation'), Event = require('../models/Event');
  const { createShareToken } = require('../saas/publicTokens');
  const { tokenHash } = require('../utils/quoteLifecycle');
  const a = await f.studio('Fictional A','Mira'), b = await f.studio('Fictional B','Aarav');
  const workspace = await Workspace.findById(a.scope.workspaceId);
  const scoped = fn => require('../saas/tenantContext').runInWorkspace(workspace, () =>
    require('../services/studioArchiveGate').withShared(fn));
  const { project, contact, quote, token, replacement } = await scoped(async () => {
    const contact = await Contact.create({ firstName:'Anika', email:'anika@example.test' });
    const project = await Project.create({ name:'Sample wedding', contactId:contact._id,
      notes:[{body:'Private accounting details'}], status:'Booked', location:'Private address' });
    const token = createShareToken();
    const quote = await Quote.create({
      title:'Sample photography', clientName:'Anika', email:contact.email, status:'Accepted',
      studioProjectId:project._id, contactId:contact._id, documentNumber:'Q-27001', expiryEnabled:false,
      acceptedAt:new Date(), items:[{ title:'Wedding', quantity:1, unitPricePaise:15000000 }],
      subtotalPaise:15000000, totalPaise:15000000, shareTokenHash:tokenHash(token),
      clientLinkOptions:{ showCrew:false, showPayments:false, showProgress:false, showDeliverables:false },
    });
    return { project, contact, quote, token, replacement:createShareToken() };
  });
  const request = async (path, status, auth, data) => {
    const response = await fetch(f.base + '/api/' + path, {
      method:data ? 'POST' : 'GET', headers:{'Content-Type':'application/json',...(auth && {Authorization:'Bearer ' + auth})},
      body:JSON.stringify(data),
    });
    const result = await response.json();
    assert.equal(response.status,status,path.split('/').at(-1) + ' ' + (result.error || result.msg || ''));
    if (status === 200) assert.equal(response.headers.get('cache-control'),'no-store');
    return result;
  };
  const path = 'studio-projects/' + project.id + '/planner/' + quote.id;
  async function projectAlerts() {
    const response = await fetch(f.base + '/api/studio-projects/' + project.id,{headers:{Authorization:'Bearer ' + a.session.token}});
    assert.equal(response.status,200);
    const detail = await response.json();
    assert.ok(!JSON.stringify(detail).includes('Lotus gardens') && !JSON.stringify(detail).includes('plannerSecret'));
    return detail.plannerReviewIds;
  }
  const review = (status = 200, body) => request(path,status,a.session.token,body);
  let share = token;
  const projectView = (status = 200) => request('quotes/' + share + '/project',status);
  const propose = (body,status = 200) => request('quotes/' + share + '/planner',status,null,body);
  const action = (context, name) => ({
    action:name, target:context.target, revision:context.plan?.revision || 0, confirm:true,
  });
  const later = { title:'Ceremony', venue:'Orchid hall', date:'2027-04-03', start:'10:00', end:'12:00', shots:'Ring exchange' };
  const earlier = { title:'Sangeet', venue:'Lotus gardens', date:'2027-04-02', start:'19:00', end:'00:15', overnight:true, shots:'First dance' };
  const submission = { revision:1, confirm:true, events:[{...later, owner:'Private', internal:true},earlier], state:'Approved', confirmed:[later] };
  await request(path,401);
  await request(path,404,b.session.token);
  assert.equal((await projectView()).planner,undefined);
  await propose(submission,404);
  await Membership.updateOne(a.scope,{$set:{role:'staff'}});
  await review(403);
  await Membership.updateOne(a.scope,{$set:{role:'owner'}});
  const start = action(await review(),'enable');
  await review(400,{...start,confirm:false});
  const enabled = await review(200,start);
  assert.equal(enabled.shared,true);
  assert.equal((await projectView()).planner.state,'Planning');
  for (const invalid of [{date:'2027-02-29'},{start:'25:00'},{end:'09:00'},{venue:''},
    {shots:'x'.repeat(601)},{key:'pretend'}, {overnight:'false'}, {date:['2027-04-03']}]) {
    await propose({...submission,events:[{...later,...invalid}]},400);
  }
  await propose({...submission,confirm:false},400);
  await propose({...submission,events:Array(21).fill(later)},400);
  const pending = await propose(submission);
  assert.equal(pending.state,'Pending');
  assert.deepEqual(await projectAlerts(),[quote.id]);
  await Membership.updateOne(a.scope,{$set:{role:'staff'}});
  assert.equal(await projectAlerts(),undefined);
  await Membership.updateOne(a.scope,{$set:{role:'owner'}});
  assert.deepEqual(pending.confirmed,[]);
  assert.equal(pending.proposal[0].title,'Sangeet');
  assert.equal(pending.proposal[0].endAt,'2027-04-02T18:45:00.000Z');
  assert.equal(pending.proposal[1].startAt,'2027-04-03T04:30:00.000Z');
  assert.deepEqual((await projectView()).planner,pending);
  const json = JSON.stringify(await projectView());
  for (const hidden of ['Private','email','anika@','15000000','plannerSecret','binding','shareHash',tokenHash(token),project.id,contact.id])
    assert.ok(!json.includes(hidden),hidden);
  await propose(submission,409);
  await review(409,action(enabled,'approve'));
  const requestChanges = action(await review(),'return');
  await review(400,requestChanges);
  const changes = await review(200,{...requestChanges,note:'Confirm the entrance.'});
  assert.equal((await projectView()).planner.note,'Confirm the entrance.');
  const revision = changes.plan.revision;
  const edited = pending.proposal.map(event => ({...event,venue:event.venue + ', East gate'}));
  await propose({...submission,revision,events:[edited[0],edited[0]]},400);
  const proposed = await propose({...submission,revision,events:edited});
  const approve = action(await review(),'approve');
  await review(400,{...approve,confirm:false});
  const approved = await review(200,{...approve,events:[later]});
  assert.deepEqual(approved.plan.confirmed,proposed.proposal);
  assert.equal((await projectView()).planner.state,'Approved');
  assert.equal(await projectAlerts(),undefined);
  await review(409,approve);
  const next = await propose({...submission,revision:approved.plan.revision,events:[later]});
  assert.deepEqual(next.confirmed,approved.plan.confirmed);
  assert.equal(next.proposal.length,1);
  assert.equal(await scoped(() => Event.countDocuments({studioProjectId:project.id})),0);
  const ordinary = await scoped(() => Quote.findById(quote.id).lean());
  assert.equal(ordinary.plannerSecret,undefined);
  const raw = await scoped(() => Quote.findById(quote.id).select('+plannerSecret').lean());
  assert.equal(require('../services/studioRecovery').safeValue(raw).plannerSecret,undefined);
  const paused = await review(200,action(await review(),'pause'));
  assert.equal((await projectView()).planner,null);
  await propose({...submission,revision:paused.plan.revision},404);
  await review(200,action(paused,'enable'));
  const update = patch => scoped(() => Quote.updateOne({_id:quote.id},{$set:patch}));
  await update({'clientLinkOptions.allowChat':false});
  assert.equal((await projectView()).planner,undefined);
  await propose(submission,403);
  await update({'clientLinkOptions.allowChat':true,linkRevokedAt:new Date()});
  await projectView(404);
  await propose(submission,404);
  await update({linkRevokedAt:null,linkExpiresAt:new Date(0)});
  await propose(submission,404);
  await update({linkExpiresAt:null,shareTokenHash:tokenHash(replacement)});
  await projectView(404);
  share = replacement;
  assert.equal((await projectView()).planner,null);
  await propose(submission,404);
  await review(200,action(await review(),'enable'));
  assert.deepEqual((await projectView()).planner.confirmed,approved.plan.confirmed);
  await scoped(() => Project.updateOne({_id:project.id},{$set:{status:'Archived'}}));
  assert.equal((await projectView()).planner,null);
  await propose(submission,404);
  await scoped(() => Project.updateOne({_id:project.id},{$set:{status:'Booked'}}));
  await scoped(() => Contact.updateOne({_id:contact.id},{$set:{email:'other@example.test'}}));
  assert.equal((await projectView()).planner,null);
  await update({email:'other@example.test'});
  assert.equal((await projectView()).planner,null);
  await review(409);
});
