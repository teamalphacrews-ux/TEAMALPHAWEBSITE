// Run on a commercial build with a relative API URL. All data and the mailer
// are disposable fixtures. STUDIO_AUDIT_MONGOD must name a local executable.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { fixture, dist } = require('./supportFixture.cjs');

test('publish and sign a project contract, share shoot details, approve a multi-day wedding plan, issue and revoke a call sheet', {
  skip: !process.env.STUDIO_AUDIT_MONGOD && 'Provide a local mongod for the disposable fixture',
}, async t => {
  const { chromium } = require('playwright');
  const directory = path.resolve(process.env.STUDIO_CONTRACT_BUILD || dist);
  assert.ok(fs.readFileSync(path.join(directory, 'index.html'), 'utf8').includes('data-studio-deployment="commercial"'));
  const f = await fixture(t, ({app}) => {
    app.use('/api', require('../saas/publicTokens').createPublicWorkspaceMiddleware());
    app.use('/api/quotes', express.json(), require('../services/studioArchiveGate').middleware(), require('../routes/publicQuoteRoutes'));
    app.use(express.static(directory));
    app.get(['/admin/studio-projects/:id', '/quote/:token', '/crew-brief'], (_,res) => res.sendFile(path.join(directory, 'index.html')));
  });
  const owner = await f.studio('Luma Studio', 'Mira');
  const { Workspace } = require('../saas/models');
  const workspace = await Workspace.findByIdAndUpdate(owner.scope.workspaceId, { $set:{ planId:'studio' } }, { returnDocument:'after' });
  const { id, share } = await require('../saas/tenantContext').runInWorkspace(workspace, () =>
    require('../services/studioArchiveGate').withShared(async () => {
      const contact = await require('../models/StudioContact').create({ firstName: 'Anika', email: 'anika@example.test' });
      const project = await require('../models/StudioProject').create({ name:'Sample wedding', contactId:contact._id, status:'Booked' });
      const share = require('../saas/publicTokens').createShareToken();
      await require('../models/Quotation').create({
        title:'Wedding photography', clientName:'Anika', email:contact.email, status:'Accepted', studioProjectId:project._id,
        contactId:contact._id, documentNumber:'Q-26001', expiryEnabled:false, acceptedAt:new Date(),
        items:[{ title:'Wedding', quantity:1, unitPricePaise:15000000 }], subtotalPaise:15000000, totalPaise:15000000,
        shareTokenHash:require('../utils/quoteLifecycle').tokenHash(share),
      });
      return { id:project.id, share };
    }));
  const mail = require('../services/studioMailer');
  let code;
  t.mock.method(mail, 'mailerReady', () => true);
  t.mock.method(mail, 'sendStudioMail', async message => {
    assert.equal(message.to, 'anika@example.test');
    code = message.text.split('\n\n')[1];
    return { accepted:true };
  });
  const browser = await chromium.launch({ executablePath:process.env.STUDIO_CONTRACT_CHROMIUM || undefined });
  t.after(() => browser.close());
  const errors = [];
  const page = async (width,height) => {
    const p = await browser.newPage({ viewport:{width,height}, isMobile:width < 700, hasTouch:width < 700,
      serviceWorkers:'block', reducedMotion:'reduce' });
    p.setDefaultTimeout(8000);
    p.on('pageerror', error => errors.push(error.message));
    await p.route('**/*', route => route.request().url().startsWith(f.base + '/') ? route.continue() : route.abort());
    await p.routeWebSocket('**/*', socket => socket.close());
    return p;
  };
  const screen = async (p, name) => {
    await p.evaluate(() => document.fonts.ready);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + ' viewport overflow');
    if (process.env.STUDIO_CONTRACT_EVIDENCE) await p.screenshot({ path:path.join(process.env.STUDIO_CONTRACT_EVIDENCE,name+'.png') });
  };
  const button = (p,name) => p.getByRole('button',{name,exact:true});
  const admin = await page(1280,820);
  await admin.addInitScript(({token,user}) => {
    localStorage.setItem('token',token);
    localStorage.setItem('user',JSON.stringify(user));
  },owner.session);
  await admin.goto(f.base + '/admin/studio-projects/' + id + '?tab=documents');
  await button(admin,'Enable planner').click();
  await button(admin,'Share planner').click();
  await admin.getByText('Ready for your clients',{exact:true}).waitFor();
  await button(admin,'New contract').click();
  await admin.getByLabel('Terms',{exact:true}).fill('One day of wedding photography.\nThe final album includes 30 pages.');
  await button(admin,'Save as template').click();
  await button(admin,'Save template').click();
  await button(admin,'Review for signing').click();
  await screen(admin,'contract-review');
  await button(admin,'Publish contract').click();
  await admin.getByText('Pending',{exact:true}).first().waitFor();
  const phone = await page(375,812);
  await phone.goto(f.base + '/quote/' + share);
  await button(phone,'Skip intro').click();
  await button(phone,'Review contract').click();
  await button(phone,'Email my code').click({ trial:true });
  await screen(phone,'contract-client');
  for (const [width,mode] of [[320,'light'],[430,'dark']]) {
    const preview = await page(width,812);
    await preview.addInitScript(mode => localStorage.setItem('studioxos.client.appearance',mode), mode);
    await preview.goto(f.base + '/quote/' + share + '#project-contract');
    await button(preview,'Email my code').click({ trial:true });
    await screen(preview,'contract-' + mode);
    await preview.close();
  }
  await button(phone,'Email my code').click();
  await phone.getByText('Check your inbox.', {exact:false}).waitFor();
  assert.match(code,/^\d{6}$/);
  await phone.getByLabel('Full name').fill('Anika');
  await phone.getByLabel('Email verification code').fill(code);
  assert.ok(await button(phone,'Sign contract').isDisabled());
  await phone.getByRole('checkbox',{name:/I have read/}).check();
  await button(phone,'Sign contract').click();
  await phone.getByText('Signed by Anika',{exact:true}).waitFor();
  await phone.locator('#project-contract-toggle').getByText('Signed',{exact:true}).waitFor();
  await phone.locator('#project-contract').evaluate(el => el.scrollIntoView({behavior:'instant'}));
  await screen(phone,'contract-signed');
  await phone.getByRole('button',{name:/Shoot details/}).click();
  await phone.getByLabel('Event name (required)').fill('Sangeet');
  await phone.getByLabel('Venue and timing').fill('Main hall, 6 pm');
  await phone.getByLabel('Reference board').fill('https://example.test/board');
  await screen(phone,'event-details');
  await button(phone,'Send to studio').click();
  await phone.getByText('Sent for studio review').waitFor();
  const records = await fetch(f.base + '/api/project-support', { headers:{Authorization:'Bearer ' + owner.session.token} });
  assert.equal(records.status,200);
  assert.ok((await records.json())[0].latestMessage.text.includes('Main hall, 6 pm'));
  await phone.locator('#project-planner-toggle').click();
  const planner = phone.locator('#project-planner');
  const addEvent = async (name,date,start,end,venue,shots,overnight = false) => {
    await button(planner,'Add event').click();
    await planner.getByLabel('Event name',{exact:true}).fill(name);
    await planner.getByLabel('Date',{exact:true}).fill(date);
    await planner.getByLabel('Starts',{exact:true}).fill(start);
    await planner.getByLabel('Ends',{exact:true}).fill(end);
    await planner.getByLabel('Venue',{exact:true}).fill(venue);
    if (overnight) await planner.getByRole('checkbox').check();
    await planner.getByLabel(/Must-have photos/).fill(shots);
    await button(planner,'Add to plan').click();
  };
  await addEvent('Wedding','2027-04-03','10:00','12:00','Orchid Hall','Ring exchange');
  await addEvent('Sangeet','2027-04-02','19:00','00:15','Lotus Gardens','First dance',true);
  await button(planner,'Send for approval').click();
  await planner.getByText('Waiting for studio approval',{exact:true}).waitFor();
  await planner.evaluate(el => el.scrollIntoView({behavior:'instant'}));
  await screen(phone,'planner-proposed');
  await admin.goto(f.base + '/admin/studio-projects/' + id);
  await button(admin,'Review schedule').click();
  await button(admin,'Request changes').click();
  await admin.getByLabel('Changes for your clients').fill('Please confirm the entrance.');
  await button(admin,'Share feedback').click();
  await admin.getByText('Changes requested',{exact:true}).waitFor();
  await phone.goto(f.base + '/quote/' + share + '#project-planner');
  await phone.reload();
  await planner.getByText('Please confirm the entrance.',{exact:true}).waitFor();
  await button(planner,'Edit Sangeet').click();
  await planner.getByLabel('Venue',{exact:true}).fill('Lotus Gardens, east gate');
  await button(planner,'Save changes').click();
  await button(planner,'Send for approval').click();
  await planner.getByText('Waiting for studio approval',{exact:true}).waitFor();
  await button(admin,'Refresh planner').click();
  await admin.getByText('Lotus Gardens, east gate',{exact:true}).waitFor();
  await button(admin,'Approve schedule').click();
  await button(admin,'Confirm approval').click();
  await admin.getByText('Schedule confirmed',{exact:true}).waitFor();
  await admin.locator('.sx-wedding').first().evaluate(el => el.scrollIntoView({behavior:'instant',block:'center'}));
  await screen(admin,'planner-approved');
  await phone.reload();
  await planner.getByText('Approved by your studio').waitFor();
  const calendar = phone.waitForEvent('download');
  await button(planner,'Download calendar').click();
  const file = fs.readFileSync(await (await calendar).path(),'utf8');
  assert.ok(file.includes('SUMMARY:Sangeet') && file.includes('SUMMARY:Wedding') && !file.includes('First dance'));
  for (const width of [320,430]) {
    await phone.setViewportSize({width,height:740});
    await planner.evaluate(el => el.scrollIntoView({behavior:'instant'}));
    await screen(phone,'planner-' + width);
  }
  await admin.reload();
  await button(admin, 'Photography agreement').click();
  await admin.getByText('Signed by Anika',{exact:true}).waitFor();
  const download = admin.waitForEvent('download');
  await button(admin,'Save copy').click();
  const receipt = fs.readFileSync(await (await download).path(),'utf8');
  assert.ok(receipt.includes('30 pages.') && receipt.includes('Signed by Anika') && receipt.includes('Version reference'));
  await button(admin,'Done').click();
  await admin.getByRole('tab',{name:'Crew',exact:true}).click();
  await button(admin,'Prepare call sheet').click();
  await admin.getByLabel('Call time and time zone').fill('12 May 2027, 7 am IST');
  await admin.getByLabel('Meeting point').fill('Orchid hall, east entrance');
  await admin.getByLabel('Assignment',{exact:true}).fill('Photograph the ceremony and family portraits.');
  await button(admin,'Review call sheet').click();
  await button(admin,'Create crew link').click();
  const guestUrl = await admin.getByLabel('Crew link',{exact:true}).inputValue();
  assert.equal(new URL(guestUrl).origin,f.base);
  const guest = await page(375,812);
  await guest.goto(guestUrl);
  await guest.getByText('Orchid hall, east entrance').waitFor();
  assert.ok(!/Anika|example.test|Sample wedding|Q-26001/.test(await guest.locator('body').innerText()));
  await screen(guest,'freelancer-call-sheet');
  await button(admin,'Revoke link').click();
  await button(admin,'Confirm revocation').click();
  await button(admin,'Prepare call sheet').waitFor();
  await guest.reload();
  await guest.getByText('This link is unavailable.',{exact:false}).waitFor();
  assert.deepEqual(errors,[]);
});
