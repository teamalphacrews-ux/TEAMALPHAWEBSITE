// Requires a commercial frontend build with a relative API URL, Playwright
// Chromium and the disposable local replica harness used by supportBrowser.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { fixture } = require('./supportFixture.cjs');

test('studio owner feedback is optional, persistent and revocable on desktop and mobile', async t => {
  const f = await fixture(t);
  const { scope, session } = await f.studio('Fictional Marigold', 'Tara');
  const browser = await chromium.launch({ executablePath: process.env.STUDIO_FEEDBACK_CHROMIUM,
    args: ['--disable-background-networking', '--disable-sync', '--disable-component-update'] });
  t.after(() => browser.close());
  const read = () => f.api('workspaces/' + scope.workspaceId + '/feedback', session.token);
  for (const [width, height] of [[1366, 900], [390, 844], [320, 568]]) {
    const page = await browser.newPage({ viewport: { width, height }, isMobile: width < 700,
      hasTouch: width < 700, serviceWorkers: 'block', reducedMotion: 'reduce' });
    page.setDefaultTimeout(12000);
    const errors = [], calls = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== f.base) return route.abort();
      if (url.pathname.endsWith('/feedback')) calls.push(request.method());
      return route.continue();
    });
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.addInitScript(({ token, user }) => {
      localStorage.setItem('token', token);
      localStorage.setItem('user', JSON.stringify(user));
    }, session);
    const panel = page.locator('.sx-owner-feedback');
    const summary = panel.locator('summary');
    const button = name => panel.getByRole('button', { name, exact: true });
    const share = panel.getByRole('checkbox', { name: /share my rating/ });
    const contact = panel.getByRole('checkbox', { name: /contact me/ });
    await page.goto(f.base + '/admin/workspace');
    await summary.waitFor();
    assert.deepEqual(calls, []);
    await summary.click();
    await panel.getByRole('combobox').selectOption('3');
    assert.equal(await share.isChecked(), false);
    assert.equal(await contact.isChecked(), false);
    assert.equal(await button('Send feedback').isDisabled(), true);
    await panel.getByRole('textbox').fill('Fictional studio workflow feedback.');
    await contact.check();
    await button('Send feedback').click();
    await panel.getByText('Saved privately.').waitFor();
    assert.equal((await read()).feedback.caseStudyContact, true);
    await page.reload();
    await summary.click();
    await contact.waitFor();
    assert.equal(await contact.isChecked(), true);
    await contact.uncheck();
    await share.check();
    await button('Save changes').click();
    await panel.getByText(/Saved for review/).waitFor();
    assert.equal((await read()).feedback.caseStudyContact, false);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    // A stitched element screenshot repeats fixed mobile navigation over a long form.
    // Check both permission controls in the actual viewport before capturing evidence.
    await share.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    for (const checkbox of [share, contact]) {
      assert.ok(await checkbox.evaluate(el => {
        const box = el.getBoundingClientRect();
        return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === el;
      }), 'A fixed control obscures a permission choice at ' + width);
    }
    if (process.env.STUDIO_FEEDBACK_EVIDENCE) await page.screenshot({
      path: path.join(process.env.STUDIO_FEEDBACK_EVIDENCE, 'owner-feedback-' + width + '.png'),
    });
    await button('Withdraw feedback').click();
    await panel.getByText(/both permissions withdrawn/).waitFor();
    assert.equal((await read()).feedback, null);
    assert.equal(await panel.getByRole('textbox').inputValue(), '');
    assert.equal(await share.isChecked(), false);
    assert.deepEqual(calls, ['GET', 'PUT', 'GET', 'PUT', 'DELETE']);
    assert.deepEqual(errors, []);
    await page.close();
  }
});
