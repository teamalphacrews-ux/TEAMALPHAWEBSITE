// Run from the repository root after building the commercial frontend with a
// relative API URL. Requires Node 22+, Playwright Chromium on the module path
// and a local standalone mongod executable (not a connection string).
//   STUDIO_AUDIT_MONGOD=/absolute/path/to/mongod node --test backend/integration/supportBrowser.cjs
// STUDIO_SUPPORT_EVIDENCE optionally overrides artifacts/support-browser.
// STUDIO_SUPPORT_AXE optionally names a local axe.min.js for WCAG 2.1 AA checks.
// All studios are disposable. No live accounts, mail, AI, Google or billing.
// The Google result is seeded. Both session exchanges and help APIs are real.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');
const { dist, fixture } = require('./supportFixture.cjs');
const out = path.resolve(process.env.STUDIO_SUPPORT_EVIDENCE || 'artifacts/support-browser');
const axe = process.env.STUDIO_SUPPORT_AXE ? fs.readFileSync(process.env.STUDIO_SUPPORT_AXE, 'utf8') : null;

const button = (locator, name) => locator.getByRole('button', { name, exact: true });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function eventually(check, message) {
  for (let n = 0; n < 70; n++) {
    const result = await check();
    if (result) return result;
    await pause(100);
  }
  assert.fail(message);
}

async function scenario(browser, f, owner, other, width, height) {
  const report = { width, height, captures: [], exceptions: [], accessibility: [], failedRequests: [] };
  const file = (tag, size = width) => path.join(out, tag + '-' + size + '.png');
  async function page() {
    const p = await browser.newPage({
      viewport: { width, height }, isMobile: width < 700, hasTouch: width < 700,
      serviceWorkers: 'block', reducedMotion: 'reduce',
    });
    p.setDefaultTimeout(7000);
    p.on('pageerror', error => report.exceptions.push(error.message));
    p.on('response', response => {
      const { pathname } = new URL(response.url());
      if (response.status() >= 400 && pathname.startsWith('/api/')) report.failedRequests.push([pathname, response.status()]);
    });
    await p.route('**/*', route => route.request().url().startsWith(f.base + '/') ? route.continue() : route.abort());
    await p.routeWebSocket('**/*', socket => socket.close());
    return p;
  }
  const member = await page(), operator = await page();
  const panel = member.getByRole('dialog', { name: 'Help & Support' });
  const helpButton = name => button(panel, name);
  const staffButton = name => button(operator, name);
  async function shot(p, tag) {
    await p.evaluate(() => document.fonts.ready);
    await pause(250);
    const size = p.viewportSize().width;
    await p.screenshot({ path: file(tag, size) });
    report.captures.push(path.basename(file(tag, size)));
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), size, tag + ' overflow');
    if (p === member) {
      assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1), tag + ' panel overflow');
    }
    if (axe) {
      if (!await p.evaluate(() => !!window.axe)) await p.evaluate(axe);
      const audit = await p.evaluate(async target => {
        const { violations } = await window.axe.run(target || document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
        });
        return violations.map(v => ({ id: v.id, selectors: v.nodes.map(n => n.target[0]).slice(0, 4) }));
      }, p === member ? '.sx-support-panel' : null);
      if (audit.length) report.accessibility.push({ tag, audit });
    }
  }
  const { scope, session } = owner;
  const count = () => f.Ticket.countDocuments(scope);
  async function ask(message, { shortcut, checkTyping } = {}) {
    const before = await f.Issue.countDocuments(scope);
    const typing = panel.locator('.sx-ask-typing');
    if (checkTyping) await member.emulateMedia({ reducedMotion: 'no-preference' });
    if (!shortcut) await panel.getByLabel('Message StudioXOS').fill(message);
    const sent = performance.now();
    await helpButton(shortcut ? message : 'Send message').click();
    if (checkTyping || shortcut) {
      await typing.waitFor();
      const animated = await typing.evaluate(el => el.getAnimations({ subtree: true }).some(a => a.playState === 'running'));
      assert.equal(animated, checkTyping === true, 'Typing animation should respect reduced motion');
      assert.equal(await panel.locator('.sx-ask-turn').count(), 0);
      assert.ok(await helpButton('Send message').isDisabled());
    }
    // Check each frame so locator polling backoff doesn't inflate the reply time.
    await member.waitForFunction(() => document.querySelector('.sx-ask-turn')?.checkVisibility());
    if (checkTyping) {
      report.replyMs = Math.round(performance.now() - sent);
      assert.ok(report.replyMs >= 1100, 'Ordinary reply appeared after ' + report.replyMs + 'ms');
      assert.ok(await typing.isHidden());
      await member.emulateMedia({ reducedMotion: 'reduce' });
    }
    const issue = await eventually(async () => {
      const rows = await f.Issue.find(scope).sort({ createdAt: -1 });
      return rows.length > before && rows[0].turns?.[0]?.answer && !rows[0].busy && rows[0];
    }, 'Expected a new answer');
    return issue;
  }
  try {
    await member.addInitScript(({ token, user }) => {
      localStorage.setItem('token', token);
      localStorage.setItem('user', JSON.stringify(user));
    }, session);
    await member.goto(f.base + '/admin/invoices');
    if (width <= 768) {
      await button(member, 'More workspace pages').click();
      const tools = member.getByRole('navigation', { name: 'More options' });
      await member.locator('#studio-iphone-more .sx-more-identity').scrollIntoViewIfNeeded();
      await member.screenshot({ path: file('more') });
      const targets = await tools.locator(':scope > a, :scope > button').evaluateAll(items =>
        items.map(el => [el.offsetWidth, el.offsetHeight, el.getBoundingClientRect().top]));
      assert.equal(targets.length, 3);
      for (const [w,h,top] of targets) {
        assert.ok(w >= 44 && h >= 44 && Math.abs(top - targets[0][2]) < 1, 'aligned More touch targets');
      }
      const order = member.getByRole('dialog', { name: 'Organize menu' });
      // The dial follows the organizer's order. The default letter rail starts at Studio.
      const more = member.getByRole('dialog', { name: 'More', exact: true });
      await button(more, 'Show menu dial').tap();
      const stops = more.getByRole('group', { name: 'More menu', exact: true }).getByRole('button');
      const dialOrder = () => stops.evaluateAll(items => items.map(el => el.getAttribute('aria-label')));
      const original = await dialOrder();
      assert.equal(original[0], 'Enquiries');
      await button(more, 'Show right-side menu').tap();
      assert.equal(await button(more, 'Billing').getAttribute('aria-pressed'), 'true');
      await button(tools, 'Organize').tap();
      const handles = order.locator('.sx-order-grip');
      const names = () => order.locator('.sx-order-name').allTextContents();
      const initial = await names();
      await handles.first().dragTo(handles.nth(2), { steps: 6 });
      assert.deepEqual(await names(), [initial[1], initial[2], initial[0], ...initial.slice(3)]);
      assert.equal(await order.getByRole('radio', { name: 'Custom order' }).isChecked(), true);
      await order.getByRole('radio', { name: 'Studio default' }).check();
      assert.deepEqual(await names(), initial);
      await button(order, 'Reorder Enquiries').tap();
      await button(order, 'Move Enquiries down').tap();
      assert.equal(await order.getByRole('radio', { name: 'Custom order' }).isChecked(), true);
      const saved = member.waitForResponse(r => r.url().endsWith('/api/studio/preferences') &&
        r.request().method() === 'PATCH' && r.request().postData()?.includes('sidebarOrder'));
      await button(order, 'Save order').tap();
      assert.equal((await saved).status(), 200);
      const expected = [original[1], original[0], ...original.slice(2)];
      await button(more, 'Show menu dial').tap();
      assert.deepEqual(await dialOrder(), expected);
      await member.evaluate(() => localStorage.clear());
      await member.reload();
      await button(member, 'More workspace pages').tap();
      await eventually(async () => (await dialOrder())[0] === expected[0], 'Saved More menu order');
      assert.deepEqual(await dialOrder(), expected);
    } else if (width <= 1100) await button(member, 'Open navigation').click();
    if (width > 1100) {
      await button(member, 'Help & Support').waitFor();
      const labels = await member.locator('.sx-desk-nav-foot .studio-nav-text').evaluateAll(items =>
        items.map(el => el.getBoundingClientRect().top));
      assert.equal(labels.length, 3);
      assert.ok(Math.max(...labels) - Math.min(...labels) < 1, 'desktop footer labels align');
    }
    await button(member, 'Help & Support').click();
    await panel.waitFor();

    const shortcut = 'Explain this invoice status';
    await helpButton(shortcut).waitFor();
    await shot(member, 'shortcuts');
    if (width === 393) {
      await member.setViewportSize({ width: 360, height: 740 });
      await shot(member, 'shortcuts');
      await member.setViewportSize({ width, height });
    }
    const invoice = await ask(shortcut, { shortcut: true });
    assert.equal(invoice.module, 'invoices');
    assert.equal(invoice.turns[0].message, shortcut);
    assert.ok(invoice.waitingForReference);
    await shot(member, 'invoice-question');
    await helpButton('New issue').click();
    await helpButton('Help articles').click();
    await panel.getByLabel('Search help articles').fill('share a quote');
    const article = panel.locator('.sx-guide').filter({ hasText: 'Share a quote with a client' });
    await article.locator('summary').click();
    await article.locator('a[href="/admin/quotations"]').waitFor();
    await shot(member, 'help-search');
    const topics = panel.getByLabel('Filter guides by topic');
    await topics.selectOption('account');
    await helpButton('Search all topics').waitFor();
    await panel.getByLabel('Search help articles').fill('how do I organise my menu?');
    await panel.locator('.sx-guide summary').filter({ hasText: 'Reorder the More menu' }).click();
    await panel.getByText(/tap More → Organize/).waitFor();
    await shot(member, 'more-guide');
    await helpButton('Ask StudioXOS').click();
    await panel.getByLabel('Message StudioXOS').fill('Draft question');
    await helpButton('Help articles').click();
    assert.equal(await topics.inputValue(), 'account');
    await helpButton('Back to your question').click();
    assert.equal(await panel.getByLabel('Message StudioXOS').inputValue(), 'Draft question');

    const quote = await ask('How do I share a quote?', { checkTyping: true });
    assert.equal(quote.turns[0].articleId || quote.articleId, 'share-quote');
    await panel.locator('a[href="/admin/quotations"]').waitFor();
    assert.equal(await count(), 0);
    report.guide = quote.turns[0].articleId || quote.articleId;
    await shot(member, 'quote');
    await helpButton('Yes, fixed').click();
    await panel.getByText('Thanks for confirming that worked.').waitFor();
    await helpButton('Helpful').click();
    await panel.locator('[aria-label="Helpful"][aria-pressed=true]').waitFor();
    await helpButton('New issue').click();
    await panel.getByText('Recent conversations').click();
    const savedQuote = panel.locator('.sx-past button').filter({ hasText: 'How do I share a quote?' });
    await savedQuote.waitFor();
    await shot(member, 'history');
    await savedQuote.click();
    await panel.getByText('Thanks for confirming that worked.').waitFor();
    assert.equal(await f.Issue.countDocuments(scope), 2);
    report.historyRestored = true;

    await helpButton('New issue').click();
    const state = await f.staleSeat(owner);
    report.before = await state();
    assert.deepEqual(report.before, { invitation: 'pending', reserved: 2, members: 1 });
    const repair = await ask('My expired invite still takes up a seat');
    assert.equal(repair.resolution, 'verified');
    report.recovery = repair.resolution;
    report.after = await state();
    assert.deepEqual(report.after, { invitation: 'expired', reserved: 1, members: 1 });
    assert.equal(await count(), 0);
    await shot(member, 'recovery');
    if (width === 393) {
      await member.setViewportSize({ width: 360, height: 740 });
      await shot(member, 'recovery');
      await member.setViewportSize({ width, height });
    }

    await helpButton('New issue').click();
    const upload = await ask('Wedding gallery stuck at 82%.');
    assert.equal(upload.turns[0].tool, 'upload');
    assert.ok(upload.eligibleAt && !upload.resolution);
    await helpButton('Create support ticket').waitFor();
    report.upload = upload.turns[0].state;
    await shot(member, 'upload');
    if (width === 393) {
      await helpButton('Not helpful').click();
      await panel.locator('[aria-label="Not helpful"][aria-pressed=true]').waitFor();
    }

    await helpButton('New issue').click();
    const urgent = await ask('Possible data breach. I can see another studio’s invoices in my account.');
    assert.equal(urgent.priority, 'urgent');
    assert.ok(urgent.eligibleAt);
    assert.ok(!urgent.repairStarted);
    await helpButton('Create support ticket').waitFor();
    await shot(member, 'urgent');
    await helpButton('Create support ticket').click();
    await helpButton('Submit ticket').waitFor();
    const subject = 'Unexpected invoice access on ' + (width < 700 ? 'mobile' : 'desktop');
    await panel.getByLabel('Subject', { exact: true }).fill(subject);
    await shot(member, 'preview');
    const attachment = 'Observed after opening the invoice list.';
    await panel.locator('.sx-support-scroll:not([hidden]) input[type=file]').setInputFiles({
      name: 'evidence.txt', mimeType: 'text/plain', buffer: Buffer.from(attachment),
    });
    await helpButton('Remove attachment').waitFor();
    await helpButton('Submit ticket').scrollIntoViewIfNeeded();
    await shot(member, 'attachment');
    report.beforeSubmit = await count();
    assert.equal(report.beforeSubmit, 0);
    // Simulate losing a successful response. Reuse the exact same user submission,
    // including the request ID, and give the UI only the retried response.
    await member.route(f.base + '/api/saas/help/tickets', async route => {
      const first = await route.fetch({ maxRedirects: 0 });
      const second = await route.fetch({ maxRedirects: 0 });
      const a = await first.json(), b = await second.json();
      report.retry = first.ok() && second.ok() && b.existing && a.ticket?.id === b.ticket?.id;
      await route.fulfill({ response: second });
    }, { times: 1 });
    await helpButton('Submit ticket').click();
    await helpButton('Refresh ticket').waitFor();
    assert.equal(report.retry, true);
    const ticket = await f.Ticket.findOne(scope);
    assert.equal(ticket.subject, subject);
    assert.equal(ticket.priority, 'urgent');
    assert.equal(ticket.attachments[0].text, attachment);
    assert.equal(ticket.attachments[0].name, 'details.txt');
    assert.equal(ticket.status, 'open');
    assert.equal(await count(), 1);
    report.submission = { status: ticket.status, priority: ticket.priority, attachments: ticket.attachments.length };
    await shot(member, 'submitted');
    const detail = 'help/tickets/' + ticket.id;
    await f.api(detail, other.session.token, 'GET', undefined, 404);
    const listing = await f.api('help/tickets', other.session.token);
    assert.ok(!JSON.stringify(listing).includes(subject));
    report.isolated = true;

    await operator.goto(f.base + '/platform');
    await staffButton('Sign in with Google').waitFor();
    const proof = await f.platformProof();
    await operator.evaluate(value => sessionStorage.setItem('sx-platform-google-proof', value), proof.browserProof);
    await operator.goto(f.base + '/platform#ticket=' + proof.ticket);
    await operator.reload();
    await operator.locator('.record').first().waitFor();
    await operator.getByRole('button', { name: /Tickets/ }).click();
    const row = operator.locator('.psInboxRow').filter({ hasText: subject });
    await row.waitFor();
    await shot(operator, 'inbox');
    await row.click();
    await staffButton('Private note').click();
    const note = 'Private investigation log.';
    await operator.locator('textarea[name=note]').fill(note);
    await staffButton('Save note').scrollIntoViewIfNeeded();
    await shot(operator, 'private-note');
    await staffButton('Save note').click();
    await operator.locator('dialog').waitFor({ state: 'hidden' });
    assert.equal((await f.Ticket.findById(ticket.id).select('+notes')).notes[0].text, note);
    const memberView = await f.api(detail, session.token);
    assert.ok(!JSON.stringify(memberView).includes(note));
    report.noteHidden = true;

    await row.click();
    await staffButton('Reply').click();
    const reply = 'We reviewed the permissions. Please refresh and confirm the list.';
    await operator.locator('textarea[name=reply]').fill(reply);
    await operator.locator('dialog select[name=status]').selectOption('resolved');
    await staffButton('Reply and resolve').scrollIntoViewIfNeeded();
    await shot(operator, 'operator-reply');
    await staffButton('Reply and resolve').click();
    await operator.locator('dialog').waitFor({ state: 'hidden' });
    assert.equal((await f.Ticket.findById(ticket.id)).status, 'resolved');
    report.resolved = true;
    await helpButton('Refresh ticket').click();
    await panel.getByText(reply, { exact: true }).waitFor();
    assert.ok(!(await panel.innerText()).includes(note));
    await panel.getByText(reply, { exact: true }).scrollIntoViewIfNeeded();
    await shot(member, 'resolved');
    const response = 'The unexpected entry is still visible after refreshing.';
    await panel.getByLabel('Your reply', { exact: true }).fill(response);
    await helpButton('Reopen ticket').click();
    await panel.getByText(response, { exact: true }).waitFor();
    await helpButton('Send reply').waitFor();
    const reopened = await f.Ticket.findById(ticket.id);
    assert.equal(reopened.status, 'open');
    assert.equal(reopened.messages.at(-1).text, response);
    assert.equal(await count(), 1);
    report.reopened = reopened.status;
    await panel.getByText(response, { exact: true }).scrollIntoViewIfNeeded();
    await shot(member, 'reopened');

    const [measurements] = await Promise.all([
      operator.waitForResponse(r => new URL(r.url()).pathname === '/api/platform/help/metrics'),
      staffButton('Metrics').click(),
    ]);
    assert.equal(measurements.status(), 200);
    report.metrics = await measurements.json();
    const cohorts = width === 393 ? 2 : 1;
    const expected = { routine: cohorts * 4, urgent: cohorts, verified: cohorts, confirmed: cohorts,
      resolved: cohorts * 2, tickets: cohorts, escalated: cohorts * 2, satisfactionPositive: cohorts,
      satisfactionTotal: cohorts === 1 ? 1 : 3, abandoned: 0, failedRepairs: 0, repeat: 0 };
    for (const [key, value] of Object.entries(expected)) assert.equal(report.metrics[key], value, key);
    await operator.getByText('Last 30 days').waitFor();
    await shot(operator, 'metrics');
    assert.deepEqual(report.exceptions, []);
    assert.deepEqual(report.failedRequests, []);
    console.log(width + 'px verified', JSON.stringify(report));
  } catch (error) {
    for (const [tag, p] of [['member', member], ['operator', operator]]) {
      if (!p.url().startsWith(f.base)) continue;
      await p.screenshot({ path: file('failed-' + tag) }).catch(() => {});
      console.log(tag, (await p.locator('body').innerText()).slice(-950));
    }
    console.log(JSON.stringify(report));
    throw error;
  } finally {
    await Promise.all([member.close(), operator.close()]);
  }
  return report;
}

test('Studio and platform support flows in two isolated studios', { timeout: 160000 }, async t => {
  assert.ok(fs.existsSync(path.join(dist, 'index.html')), 'Build the commercial frontend first');
  fs.mkdirSync(out, { recursive: true });
  const f = await fixture(t);
  const desktop = await f.studio('Daybreak Studio', 'Mira');
  const mobile = await f.studio('Evening Studio', 'Jay');
  const browser = await chromium.launch({ headless: true, args: ['--disable-background-networking'] });
  try {
    const reports = [
      await scenario(browser, f, desktop, mobile, 1360, 930),
      await scenario(browser, f, mobile, desktop, 393, 852),
    ];
    fs.writeFileSync(path.join(out, 'ui-results.json'), JSON.stringify(reports, null, 2) + '\n');
  } finally {
    await browser.close();
  }
});
