// Optional offline smoke test. Requires Playwright plus a Chromium binary supporting unpacked extensions.
const { chromium } = require('playwright');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const id = 'gfgbmgabahmfndendamhljflcclhlpie';
const dev = process.argv.includes('--dev');
const extension = join(__dirname, 'dist', dev ? 'studio-focus-dev' : 'studio-focus');
const origin = dev ? 'http://127.0.0.1:5324' : 'https://studioxos.com';

async function run() {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    ...(process.env.CHROMIUM_PATH && { executablePath: process.env.CHROMIUM_PATH }),
    headless: true,
    args: ['--no-first-run', '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 6000 });
    assert.equal(worker.url(), 'chrome-extension://' + id + '/worker.js');
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<h1>Mock Studio</h1>' }));
    await page.goto(origin + '/admin');
    const send = message => page.evaluate(([target, payload]) => chrome.runtime.sendMessage(target, payload), [id, message]);
    const rules = () => worker.evaluate(() => chrome.declarativeNetRequest.getSessionRules());
    assert.deepEqual(await send({ type: 'status' }), { ok: true, active: false, sessionId: null, endsAt: null });
    const start = { type: 'start', sessionId: 'qa', endsAt: Date.now() + 60000 };
    assert.equal((await send(start)).active, true);
    assert.equal((await rules()).length, 1);
    const hits = (url, type = 'main_frame') => worker.evaluate(async request =>
      (await chrome.declarativeNetRequest.testMatchOutcome(request)).matchedRules.length, { url, type });
    for (const host of ['www.youtube.com', 'youtu.be', 'instagram.com', 'web.snapchat.com', 'm.facebook.com', 'web.whatsapp.com', 'discord.com']) {
      assert.equal(await hits('https://' + host + '/'), 1, host);
    }
    for (const host of ['youtube.com.example.org', 'notyoutube.com', 'open.spotify.com', 'studioxos.com']) {
      assert.equal(await hits('https://' + host + '/'), 0, host);
    }
    assert.equal(await hits('https://www.youtube.com/', 'image'), 0);
    await page.goto(origin + '/outside');
    assert.equal((await send({ type: 'status' })).ok, false);
    await page.goto(origin + '/admin/settings');
    const popup = await context.newPage();
    await popup.goto('chrome-extension://' + id + '/popup.html');
    await popup.locator('button').click({ timeout: 5000 });
    await popup.getByText('Sites are available').waitFor({ timeout: 3000 });
    await popup.close();
    assert.equal((await rules()).length, 0);
    assert.equal((await send({ ...start, endsAt: Date.now() + 1500 })).active, true);
    await page.close();
    await new Promise(resolve => setTimeout(resolve, 3000));
    assert.equal((await rules()).length, 0, 'alarm releases the rule after the studio tab closes');
    console.log('Focus extension verified at ' + origin);
  } finally {
    await context.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
