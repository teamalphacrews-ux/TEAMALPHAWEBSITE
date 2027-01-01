// Use the commercial build with VITE_API_URL empty and a disposable replica set.
// All browser traffic stays on the fixture server. No actual DNS checks are made.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { Resolver } = require('node:dns/promises');
const { fixture } = require('./supportFixture.cjs');

test('a studio owner can request, verify and withdraw a domain without activating it', async t => {
  const f = await fixture(t);
  const { session, scope } = await f.studio('Fictional Rose', 'Tara');
  const { Workspace } = require('../saas/models');
  const browser = await chromium.launch({ executablePath: process.env.STUDIO_FEEDBACK_CHROMIUM,
    args: ['--disable-background-networking', '--disable-sync', '--disable-component-update'] });
  t.after(() => browser.close());
  let record = '';
  t.mock.method(Resolver.prototype, 'resolveTxt', async name => {
    assert.equal(name, '_studio-x-os.couples.fictional.test.');
    return [[record]];
  });
  for (const [width, height] of [[1366,900],[390,844],[320,568]]) {
    await Workspace.updateOne({ _id: scope.workspaceId }, { $unset: { portalLastLookup: 1 } });
    const page = await browser.newPage({ viewport: { width, height }, isMobile: width < 700, hasTouch: width < 700,
      serviceWorkers: 'block', reducedMotion: 'reduce' });
    page.setDefaultTimeout(9500);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', r => new URL(r.request().url()).origin === f.base ? r.continue() : r.abort());
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.addInitScript(({ token, user }) => {
      localStorage.setItem('token', token);
      localStorage.setItem('user', JSON.stringify(user));
    }, session);
    await page.goto(f.base + '/admin/workspace');
    const panel = page.locator('.sx-domain');
    const button = name => panel.getByRole('button', { name, exact: true });
    await panel.locator('summary').click();
    await panel.getByLabel('Client subdomain').fill('couples.fictional.test');
    await button('Get TXT record').click();
    record = await panel.locator('dd').last().innerText();
    assert.match(record, /^studio-x-os=[0-9a-f]{48}$/);
    await button('Verify ownership').click();
    await panel.getByText('DNS ownership verified.').waitFor();
    await panel.getByText('the standard Studio X OS address').waitFor();
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    if (process.env.STUDIO_FEEDBACK_EVIDENCE) {
      await panel.getByText('DNS ownership verified.').evaluate(el => el.scrollIntoView({block:'center'}));
      await page.screenshot({path: process.env.STUDIO_FEEDBACK_EVIDENCE + '/domain-' + width + '.png'});
    }
    await button('Remove check').click();
    await panel.getByText(/Domain check removed/).waitFor();
    await panel.getByLabel('Client subdomain').waitFor();
    assert.deepEqual(errors, []);
    await page.close();
  }
});
