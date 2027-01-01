// Local commercial build, disposable studio records, and a local operator fixture.
// No real account, browser profile, client records or public website involved.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { fixture } = require('./supportFixture.cjs');

test('review, approve, independently publish then withdraw a studio story from the commercial homepage', async t => {
  const f = await fixture(t);
  process.env.SAAS_PUBLIC_STUDIO_STORIES = 'true';
  t.after(() => { delete process.env.SAAS_PUBLIC_STUDIO_STORIES; });
  const { session } = await f.studio('Fictional Orchid', 'Eva');
  const browser = await chromium.launch({ executablePath: process.env.STUDIO_FEEDBACK_CHROMIUM,
    args: ['--disable-background-networking', '--disable-sync', '--disable-component-update'] });
  t.after(() => browser.close());
  const errors = [];
  async function open(width, height) {
    const page = await browser.newPage({ viewport:{width,height}, isMobile:width < 700, hasTouch:width < 700,
      serviceWorkers:'block', reducedMotion:'reduce' });
    page.setDefaultTimeout(10500);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', r => new URL(r.request().url()).origin === f.base ? r.continue() : r.abort());
    await page.routeWebSocket('**/*', socket => socket.close());
    return page;
  }
  const shot = async (page,name) => {
    if (process.env.STUDIO_FEEDBACK_EVIDENCE)
      await page.screenshot({ path:process.env.STUDIO_FEEDBACK_EVIDENCE + '/' + name + '.png' });
  };
  const owner = await open(390,844);
  await owner.addInitScript(({ token, user }) => {
    localStorage.setItem('token',token);
    localStorage.setItem('user',JSON.stringify(user));
  }, session);
  await owner.goto(f.base + '/admin/workspace');
  const form = owner.locator('.sx-owner-feedback');
  await form.locator('summary').click();
  await form.getByRole('combobox').selectOption('3');
  await form.getByRole('textbox').fill('A fictional wedding studio review.');
  await form.getByRole('checkbox',{name:/share my rating/}).check();
  await form.getByRole('checkbox',{name:/anonymous case study/}).check();
  const send = form.getByRole('button',{name:'Send feedback'});
  assert.ok(await send.isDisabled());
  await form.getByLabel('What was difficult before?').fill('Shoot details were split across chats.');
  await form.getByLabel('What did you change in Studio X OS?').fill('We shared a single brief with the crew.');
  await form.getByLabel('What happened afterwards?').fill('Both teams could check the same timing.');
  await send.click();
  await form.getByText(/Saved for review/).waitFor();
  const reviews = async () => (await (await fetch(f.base + '/api/saas/studio-stories')).json()).entries;
  assert.deepEqual(await reviews(),[]);
  const staff = await open(1366,900);
  const button = name => staff.getByRole('button',{name,exact:true});
  await staff.goto(f.base + '/platform');
  await button('Sign in with Google').waitFor();
  const proof = await f.platformProof();
  await staff.evaluate(value => sessionStorage.setItem('sx-platform-google-proof',value),proof.browserProof);
  await staff.goto(f.base + '/platform#ticket=' + proof.ticket);
  await staff.reload();
  await button('Reviews').click();
  await staff.getByText('Shoot details were split across chats.').waitFor();
  await button('Approve').click();
  await button('Confirm approve').click();
  await staff.getByText('No entries in this queue.').waitFor();
  assert.deepEqual(await reviews(),[]);
  await button('Approved').click();
  await button('Publish').click();
  await button('Cancel').click();
  assert.deepEqual(await reviews(),[]);
  await button('Publish').click();
  await button('Confirm publish').click();
  await button('Unpublish').waitFor();
  await shot(staff,'moderation-1366');
  await staff.setViewportSize({width:320,height:620});
  assert.ok(await staff.evaluate(()=>document.documentElement.scrollWidth <= 321));
  await button('Client domains').click();
  await staff.getByText('No entries in this queue.').waitFor();
  assert.equal((await reviews()).length,1);
  for (const [width,height] of [[320,640],[390,844],[1366,900]]) {
    const visitor = await open(width,height);
    const publication = visitor.waitForRequest(r => r.url().endsWith('/api/saas/studio-stories'));
    await visitor.goto(f.base + '/#plans');
    await visitor.locator('#plans').scrollIntoViewIfNeeded();
    const req = await publication;
    const headers = await req.allHeaders();
    for (const field of ['authorization','referer','cookie','x-studio-device']) assert.equal(headers[field],undefined);
    const stories = visitor.locator('.sx-stories');
    await stories.getByText('Both teams could check the same timing.').waitFor();
    assert.doesNotMatch(await stories.innerText(),/Fictional Orchid|Eva/);
    assert.ok(await stories.evaluate(el=>el.scrollWidth <= el.clientWidth+1));
    await stories.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await shot(visitor,'story-'+width);
    await visitor.close();
  }
  await owner.bringToFront();
  await form.getByRole('button',{name:'Withdraw feedback'}).click();
  await form.getByText(/Feedback removed/).waitFor();
  assert.deepEqual(await reviews(),[]);
  assert.deepEqual(errors,[]);
});
