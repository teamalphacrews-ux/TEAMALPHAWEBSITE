'use strict';

// Local fixture smoke test and captioned practice clips. No real account,
// deployment URL, profile, credential, recording of the desktop or Graph client.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright-core');

const [, , executablePath, output] = process.argv;
const origin = 'https://studioxos-review.invalid';
const root = path.resolve(__dirname, '../../frontend/.vite/whatsapp-review');
const files = new Map([
  ['/index.html', 'text/html; charset=utf-8'], ['/review.js', 'text/javascript'],
  ['/review.css', 'text/css'], ['/icon.png', 'image/png'],
]);
const viewport = { width: 1440, height: 980 };
const fps = 12;
const reply = 'StudioXOS QA confirms your test enquiry QA-104.';
const booking = 'Your photography booking QA-104 is confirmed for 14 January 2027 at 10 am IST. Reply here if you need to change the time.';

async function openFixture(context, failures) {
  await context.routeWebSocket('**/*', socket => {
    failures.push('Unexpected WebSocket');
    return socket.close();
  });
  await context.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'GET' || !files.has(url.pathname) || request.url() !== origin + url.pathname) {
      failures.push('Request outside the four-file fixture');
      return route.abort();
    }
    const asset = path.join(root, url.pathname);
    assert.equal(fs.realpathSync(asset), fs.realpathSync(root) + url.pathname);
    return route.fulfill({ path: asset, contentType: files.get(url.pathname) });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  page.on('pageerror', e => failures.push(e.name));
  page.on('popup', popup => { failures.push('Unexpected popup'); void popup.close(); });
  await page.goto(origin + '/index.html');
  await page.getByRole('textbox', { name: 'Reply to Maya Rao', exact: true }).waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  assert.ok(await page.locator('img').first().evaluate(async img => {
    await img.decode();
    return img.naturalWidth > 0;
  }));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  return page;
}

// Capture only the synthetic page. Repeat held frames so the playback timing
// is independent of CI runner speed. The footer sits outside the app viewport.
function recorder(page, dir) {
  let frame = 0;
  const captions = [];
  const file = n => path.join(dir, String(n).padStart(5, '0') + '.jpg');
  async function hold(count = 1) {
    const first = file(frame++);
    await page.screenshot({ path: first, type: 'jpeg', quality: 95, animations: 'disabled', caret: 'hide' });
    for (let i = 1; i < count; i++) fs.linkSync(first, file(frame++));
  }
  async function point(target) {
    await target.scrollIntoViewIfNeeded();
    const rect = await target.boundingBox();
    assert.ok(rect, 'Control must be visible');
    const x = rect.x + Math.min(90, rect.width / 2), y = rect.y + rect.height / 2;
    await page.mouse.move(x, y);
    // The ring is an editorial pointer only. Leave actual UI events to Playwright.
    const ring = await page.evaluateHandle(({ x, y }) => {
      const el = document.createElement('div');
      Object.assign(el.style, {
        position: 'fixed', zIndex: 2147483647, pointerEvents: 'none', borderRadius: '50%',
        width: '24px', height: '24px', left: x - 12 + 'px', top: y - 12 + 'px',
        background: '#1dba9670', border: '2px solid white', boxShadow: '0 0 0 2px #086853',
      });
      document.body.append(el);
      return el;
    }, { x, y });
    await hold(3);
    await ring.evaluate(el => el.remove());
    await ring.dispose();
  }
  async function click(target) {
    await point(target);
    await target.click();
  }
  async function select(label, value) {
    const field = page.getByLabel(label, { exact: true });
    await point(field);
    await field.selectOption(value);
    await hold(8);
  }
  async function type(target, value) {
    await click(target);
    for (const char of value) {
      await page.keyboard.type(char);
      await hold();
    }
    assert.equal(await target.inputValue(), value);
    await hold(5);
  }
  function encode(kind) {
    const font = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
    const label = (text, size, color, x, y) =>
      "drawtext=fontfile=" + font + ":text='" + text + "':fontsize=" + size + ':fontcolor=' + color + ':x=' + x + ':y=' + y;
    const filters = [
      'pad=iw:ih+100:0:0:color=0x0C1015',
      'drawbox=x=38:y=1002:w=4:h=56:color=0x65E5C0:t=fill',
      label(kind === 'Messaging' ? '01   /   MESSAGING' : '02   /   TEMPLATE PREVIEW', 15, '0x65E5C0', 60, 1004),
      label('Rehearsal · Synthetic data · Not for submission', 18, '0xFFE2A2', 'w-tw-40', 1020),
      ...captions.map(({ start, text }, i) => label(text, 23, 'white', 60, 1032) +
        ":enable='between(n," + start + ',' + ((captions[i + 1]?.start ?? frame) - 1) + ")'"),
      'fps=24', 'format=yuv420p',
    ];
    const dest = path.join(output, 'StudioXOS-' + kind + '-Rehearsal.mp4');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-n',
      '-framerate', String(fps), '-start_number', '0', '-i', path.join(dir, '%05d.jpg'),
      '-vf', filters.join(','), '-an', '-map_metadata', '-1', '-c:v', 'libx264',
      '-threads', '2', '-preset', 'veryfast', '-crf', '16', '-movflags', '+faststart', dest]);
    const duration = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1', dest], { encoding: 'utf8' }));
    assert.ok(duration > 6 && Math.abs(duration - frame / fps) < 0.15);
    console.log(kind + ' rehearsal verified (' + duration.toFixed(1) + ' seconds).');
  }
  return { hold, click, type, select, encode, caption: text => captions.push({ start: frame, text }) };
}

async function record(browser, kind) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-frames-'));
  const context = await browser.newContext({ viewport, locale: 'en-US', timezoneId: 'Asia/Kolkata',
    deviceScaleFactor: 1, serviceWorkers: 'block', acceptDownloads: false, reducedMotion: 'reduce' });
  try {
    const failures = [];
    const page = await openFixture(context, failures);
    const { hold, click, type, select, encode, caption } = recorder(page, dir);
    const button = name => page.getByRole('button', { name, exact: true });
    const messaging = kind === 'Messaging';
    if (messaging) {
      caption('Review the enquiry in the studio inbox');
      await hold(26);
      caption('Compose a reply within the open reply window');
      await type(page.locator('#meta-reply'), reply);
      await hold(11);
      await click(button('Send reply'));
    } else {
      caption('Open a conversation outside the reply window');
      await hold(18);
      await click(page.getByRole('button', { name: /Dev Shah/ }));
      await hold(18);
      caption('Select a sample booking template');
      await click(button('Template'));
      await select('Approved template', '0');
      caption('Fill in the booking reference, date and time');
      for (const [i, value] of ['QA-104', '14 January 2027', '10 am IST'].entries()) {
        await type(page.getByLabel('Parameter ' + (i + 1), { exact: true }), value);
      }
      await page.getByText(booking, { exact: true }).waitFor();
      caption('Link the original opt-in request to this booking');
      await select('Opt-in source', 'whatsapp');
      await select('Update type', 'booking');
      await select('Opt-in message', { index: 1 });
      assert.ok(await button('Send template').isDisabled());
      caption('Confirm permission and review the template');
      await click(page.getByRole('checkbox', { name: 'The client opted in to this update.', exact: true }));
      await hold(20);
      await click(button('Send template'));
    }
    await page.getByText('Simulated delivery', { exact: true }).waitFor();
    await page.locator('.client').getByText(messaging ? reply : booking, { exact: true }).waitFor();
    caption('Check the matching text in the simulated client preview');
    await hold(42);
    assert.equal(page.url(), origin + '/index.html');
    assert.deepEqual(failures, []);
    encode(kind);
  } finally {
    await context.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  assert.ok(executablePath && output, 'Pass the CI Chrome executable and an empty output directory.');
  assert.deepEqual(fs.readdirSync(output), []);
  const browser = await chromium.launch({ executablePath, args: [
    '--disable-background-networking', '--disable-sync', '--host-resolver-rules=MAP * ~NOTFOUND',
  ] });
  try {
    await record(browser, 'Messaging');
    await record(browser, 'Templates');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
