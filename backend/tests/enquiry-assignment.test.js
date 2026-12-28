const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { randomUUID } = require('node:crypto');

test('intake rotates only among active enquiry managers and a retry cannot consume another assignment', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Needs a disposable replica',
}, async t => {
  const server = await require('../integration/supportFixture.cjs').fixture(t, ({app}) => {
    const intake = require('../routes/enquiryForms');
    const access = require('../saas/access').createWorkspaceMiddleware();
    const gate = require('../services/studioArchiveGate').middleware();
    app.use('/api/leads', express.json(), access, gate, require('../routes/leadroutes'));
    app.use('/api/studio/settings/enquiry-form', express.json(), access, gate, intake.manage);
    app.use('/api/enquiry-forms', express.json(), access, require('../saas/publicTokens').createPublicWorkspaceMiddleware(), gate, intake.publicForm);
  });
  const owner = await server.studio('Wedding sample','Riya');
  const { Workspace, Membership, Account } = require('../saas/models');
  const workspace = await Workspace.findByIdAndUpdate(owner.scope.workspaceId, { $set:{planId:'scale'} }, {returnDocument:'after'});
  const run = fn => require('../saas/tenantContext').runInWorkspace(workspace, () =>
    require('../services/studioArchiveGate').withShared(fn));
  const membership = await Membership.findOne(owner.scope);
  const User = require('../models/User'), Lead = require('../models/Lead');
  async function seat(name,role,modules) {
    const email=name+'@example.test';
    const user = await run(()=>User.create({firstName:name,email,password:'sample',role:'admin',moduleAccess:modules}));
    const account = await Account.create({firstName:name,email,passwordHash:'fixture'});
    await Membership.create({workspaceId:workspace._id,accountId:account._id,localUserId:user._id,role});
    return user.id;
  }
  const manager = await seat('Leela','admin',['enquiries']);
  await seat('Staff','staff',['enquiries']);
  const excluded = await seat('Crew','admin',['crew']);
  async function call(path,method,body,status=200) {
    const result=await fetch(server.base+'/api/'+path,{method,headers:{'Content-Type':'application/json',
      ...(!path.startsWith('enquiry-forms') && {Authorization:'Bearer '+owner.session.token})},body:body && JSON.stringify(body)});
    assert.equal(result.status,status,method+' '+path);
    return result.json();
  }
  const owners=await call('leads/sales-owners','GET');
  assert.deepEqual(owners.map(item=>item.id),[String(membership.localUserId),manager]);
  assert.equal('email' in owners[0],false);
  const path='studio/settings/enquiry-form';
  const {form}=await call(path,'GET');
  const settings=await call(path,'PUT',{...form,enabled:true,autoAssign:true});
  const url='enquiry-forms/'+settings.form.path.split('/').pop();
  const records=['Meera','Arjun','Rhea'].map((name,i)=>({name,email:name+'@example.test',phone:'',requestId:randomUUID().replaceAll('-',''),
    whatsapp:false,contactConsent:true,source:'Instagram',eventType:'Wedding',salesOwner:excluded,website:'',budget:String(20000+i)}));
  const submit = input=>call(url,'POST',input,202);
  await Promise.all([submit(records[0]),submit(records[0])]);
  await submit(records[1]);
  const leads=await run(()=>Lead.find().sort({_id:1}));
  assert.equal(leads.length,2);
  assert.deepEqual(leads.map(lead=>String(lead.salesOwner)),owners.map(item=>item.id));
  const route='leads/'+leads[0].id+'/sales-owner';
  const previous=owners[0].id;
  await call(route,'PATCH',{ownerId:excluded,previous},409);
  await call(route,'PATCH',{ownerId:manager,previous});
  await call(route,'PATCH',{ownerId:null,previous},409);
  await call(route,'PATCH',{ownerId:null,previous:manager});
  await Membership.updateOne({workspaceId:workspace._id,localUserId:manager},{ $set:{state:'removed'} });
  await call(route,'PATCH',{ownerId:manager,previous:null},409);
  await submit(records[2]);
  assert.equal(String((await run(()=>Lead.findOne({name:'Rhea'}))).salesOwner),previous);
});
