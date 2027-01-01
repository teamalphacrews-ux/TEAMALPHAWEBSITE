import test from 'node:test';
import assert from 'node:assert/strict';
import { guidesForDeployment } from '../src/saas/productDocsContent.js';
import { STUDIO_PLANS } from '../src/saas/signupIntent.js';
import { applyStudioSearchHead, studioRobots, studioSearchPages, studioSitemap } from '../commercial-homepage/search.mjs';
import { renderStudioPages } from '../commercial-homepage/prerender.mjs';

const markup = await renderStudioPages(studioSearchPages);
const fixture = '<html><head><title>Generic</title><meta property="og:title" content="Generic"></head><body></body></html>';

test('the sitemap lists only canonical product, guide and help URLs', () => {
  const urls = [...studioSitemap().matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url);
  assert.equal(new Set(urls).size, urls.length);
  assert.ok(urls.includes('https://studioxos.com/'));
  for (const guide of guidesForDeployment(true)) {
    assert.ok(urls.includes('https://studioxos.com/studio-os/docs/' + guide.slug), guide.slug);
  }
  assert.ok(urls.includes('https://studioxos.com/studio-os/support'));
  assert.ok(urls.every(url => !/\/(?:admin|platform|signup|login|quote|invoice|join|assets)(?:\/|$)/.test(url)));
  assert.match(studioRobots(), /Sitemap: https:\/\/studioxos\.com\/sitemap\.xml/);
});

test('guide aliases advertise the same canonical page and guide content', () => {
  const direct = studioSearchPages.routes.find(page => page.path === '/studio-os/docs/client-guide' && !page.servedAt);
  const alias = studioSearchPages.routes.find(page => page.servedAt === '/docs/client-guide');
  assert.equal(alias.path, direct.path);
  assert.equal(applyStudioSearchHead(fixture, alias), applyStudioSearchHead(fixture, direct));
  assert.match(markup.get(alias.path), /<h1>[^<]+<\/h1>/);
  const html = applyStudioSearchHead(fixture, alias);
  assert.match(html, /rel="canonical" href="https:\/\/studioxos\.com\/studio-os\/docs\/client-guide"/);
  assert.equal((html.match(/property="og:title"/g) ?? []).length, 1);
  assert.doesNotMatch(html, /noindex|Generic/);
});

test('the private fallback and account routes ship noindex without a home canonical', () => {
  const privateRoutes = studioSearchPages.routes.filter(page => !page.description);
  for (const page of [studioSearchPages.appShell, ...privateRoutes]) {
    const html = applyStudioSearchHead(fixture, page);
    assert.match(html, /name="robots" content="noindex, nofollow"/);
    assert.doesNotMatch(html, /rel="canonical"|property="og:title"|application\/ld\+json/);
  }
});

test('home metadata uses the published INR plan prices and contains no invented ratings', () => {
  const html = applyStudioSearchHead(fixture, studioSearchPages.home);
  const schema = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
  const app = schema['@graph'].find(entity => entity['@type'] === 'SoftwareApplication');
  assert.deepEqual(app.offers.map(offer => [offer.name, offer.price, offer.priceCurrency]),
    STUDIO_PLANS.map(plan => [plan.name, plan.monthlyAmount, plan.currency]));
  assert.deepEqual(schema['@graph'].map(entity => entity['@type']), ['Organization', 'WebSite', 'SoftwareApplication']);
  assert.ok(schema['@graph'].every(entity => entity.url === 'https://studioxos.com/'));
  assert.equal(app.aggregateRating, undefined);
  assert.equal(app.review, undefined);
  assert.match(html, /rel="canonical" href="https:\/\/studioxos\.com\/"/);
});

test('the first response includes the actual tour, prices, guides and policies', () => {
  const home = markup.get('/');
  assert.equal(home.match(/<h1[ >]/g)?.length, 1);
  assert.match(home, /home-vision-20261223\/overview-desktop\.webp/);
  assert.match(home, /home-vision-20261223\/overview-demo\.mp4/);
  assert.match(home, /home-vision-20261223\/team-chat-desktop\.webp/);
  assert.doesNotMatch(home, /home-(opening-)?20261215|mobile-tour\/overview/);
  assert.match(home, /From enquiry.*to final album[.]/);
  const hero = home.match(/<h1[^>]*>(.*?)<\/h1>/s)[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
  assert.equal(hero, 'Studio software for pro wedding photographers.');
  assert.match(home, /Quote multi-day weddings, assign second shooters and track instalments/);
  assert.match(home, /approve album layouts/);
  assert.match(studioSearchPages.home.title, /pro wedding photographers/i);
  assert.match(home, /Provider setup is required and API usage may cost extra/);
  assert.match(home, /Each email request needs a configured studio mailbox and owner approval/);
  assert.match(home, /WhatsApp Business setup and client opt-in/);
  assert.match(home, /14 WhatsApp automations/);
  assert.match(home, /Team alerts require separate permission/);
  assert.match(home, /Start with your/);
  assert.match(home, /14 days free · No card needed/);
  assert.match(home, /href="\/signup" class="fx-cta"/);
  assert.match(home, /aria-label="Wedding workflow"/);
  for (const label of ['Enquiry', 'Quote', 'Invoice', 'Shoot day', 'Editing', 'Delivery']) {
    assert.ok(home.includes('<strong>' + label + '</strong>'), label);
  }
  assert.ok(home.indexOf('id="product-demo"') < home.indexOf('id="smart-link"'));
  assert.ok(home.indexOf('id="smart-link"') < home.indexOf('id="on-the-go"'));
  for (const id of ['workspace', 'product-demo', 'experience', 'on-the-go', 'control', 'intelligence',
    'smart-link', 'team-chat', 'financial-intelligence', 'start']) {
    assert.ok(home.includes('id="' + id + '"'), id);
  }
  const targets = new Set([...home.matchAll(/ id="([^"]+)"/g)].map(match => match[1]));
  for (const [, anchor] of home.matchAll(/href="#([^"]+)"/g)) assert.ok(targets.has(anchor), anchor);
  assert.match(home, /id="plans"/);
  for (const plan of STUDIO_PLANS) assert.ok(home.includes('₹' + plan.monthlyAmount));
  for (const guide of guidesForDeployment(true)) {
    const page = markup.get('/studio-os/docs/' + guide.slug);
    assert.match(page, /class="docs-article"/);
    for (const section of guide.sections) assert.ok(page.includes('id="' + section.id + '"'), guide.slug);
  }
  assert.match(markup.get('/studio-os/privacy'), /class="xh-wrap xh-policy"/);
  assert.match(markup.get('/studio-os/support'), /mailto:support@studioxos.com/);
  assert.equal(markup.has('/signup'), false);
});

test('the initial support HTML includes self-service help and working guide destinations', () => {
  const support = markup.get('/studio-os/support');
  assert.match(support, /<h1>Studio X OS support<\/h1>/);
  assert.match(support, /href="\/studio-os\/forgot-password"/);
  assert.match(support, /href="tel:\+919110603953"/);
  assert.match(support, /id="topics"/);
  for (const slug of ['troubleshooting', 'client-guide', 'team-access#plan']) {
    const target = '/studio-os/docs/' + slug;
    assert.ok(support.includes('href="' + target + '"'), target);
    const [path, anchor] = target.split('#');
    assert.ok(markup.has(path), path);
    if (anchor) assert.ok(markup.get(path).includes('id="' + anchor + '"'), anchor);
  }
});

test('all public HTML has distinct metadata, valid breadcrumbs and existing preview assets', async () => {
  const { existsSync } = await import('node:fs');
  const { home, routes } = studioSearchPages;
  const pages = [home, ...routes.filter(route => route.description && !route.servedAt)];
  assert.equal(new Set(pages.map(page => page.title)).size, pages.length);
  assert.equal(new Set(pages.map(page => page.description)).size, pages.length);
  assert.deepEqual([...studioSitemap().matchAll(/<loc>https:\/\/studioxos\.com([^<]+)<\/loc>/g)].map(match => match[1]), pages.map(p => p.path));
  for (const page of pages) {
    const html = applyStudioSearchHead(fixture, page);
    assert.equal((markup.get(page.path).match(/<h1[ >]/g) ?? []).length, 1);
    const image = html.match(/property="og:image" content="https:\/\/studioxos\.com([^"]+)"/)[1];
    assert.ok(existsSync(new URL('../public' + image, import.meta.url)), image);
    assert.doesNotMatch(html, /noindex|undefined/);
    if (page === home) continue;
    const schema = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
    assert.equal(schema['@type'], 'BreadcrumbList');
    assert.equal(schema.itemListElement.at(-1).item, 'https://studioxos.com' + page.path);
  }
});

test('product walkthroughs and all public pages are reachable by following static links from home', () => {
  const { home, routes } = studioSearchPages;
  const pages = new Map([home, ...routes.filter(route => route.description && !route.servedAt)].map(page => [page.path, page]));
  const reached = new Set(['/']);
  for (const path of reached) {
    for (const [, href] of markup.get(path).matchAll(/href="(\/[^"#?]*)/g)) {
      if (pages.has(href)) reached.add(href);
      else assert.ok(href.startsWith('/assets/') || ['/studio-os/login', '/studio-os/forgot-password', '/signup'].includes(href), href);
    }
  }
  assert.deepEqual(reached, new Set(pages.keys()));
  for (const alias of routes.filter(page => page.servedAt)) {
    assert.equal(applyStudioSearchHead(fixture, alias), applyStudioSearchHead(fixture, pages.get(alias.path)));
  }
});

test('Render maps every clean sitemap URL to its generated file ahead of the private fallback', async () => {
  const { readFile } = await import('node:fs/promises');
  const blueprint = await readFile(new URL('../../render.commercial.yaml', import.meta.url), 'utf8');
  const routes = blueprint.split('runtime: static')[1].split('headers:')[0];
  const rules = [...routes.matchAll(/- type: rewrite\s+source: (\S+)\s+destination: (\S+)/g)];
  function resolve(url) {
    if (url === '/') return '/index.html';
    for (const [, source, dest] of rules) {
      if (source === '/*' || source === url) return dest;
      if (source.endsWith('/:slug') && url.slice(0, url.lastIndexOf('/')) === source.slice(0, -6)) {
        return dest.replace(':slug', url.split('/').at(-1));
      }
    }
  }
  for (const url of markup.keys()) {
    assert.equal(resolve(url), url === '/' ? '/index.html' : url + '/index.html', url);
  }
  for (const path of ['/admin/projects', '/platform', '/quote/example', '/invoice/example', '/studio-os/auth/callback', '/studio-os/docs/unknown-article']) {
    assert.equal(resolve(path), '/studio-app.html', path);
  }
});

test('every photography example is visible on the homepage and in its relevant articles', async () => {
  const { workflowLinks } = await import('../src/saas/workflowLinks.js');
  const { workflows } = await import('../commercial-homepage/workflows.mjs');
  const home = markup.get('/').replace(/<details[\s\S]*?<\/details>/g, '');
  assert.match(home, /photography studio management software/i);
  assert.deepEqual(workflows.map(item => item.path).sort(), Object.values(workflowLinks).map(item => item.path).sort());
  const linked = new Set();
  for (const { path, guides } of Object.values(workflowLinks)) {
    const link = 'href="' + path + '"';
    assert.ok(home.includes(link), path);
    const page = markup.get(path);
    assert.match(page, /id="example"/);
    assert.match(page, /href="#example"/);
    assert.match(page, /href="\/signup"/);
    for (const slug of guides) {
      assert.ok(!linked.has(slug), slug);
      linked.add(slug);
      assert.ok(markup.get('/studio-os/docs/' + slug)?.includes(link), slug);
    }
    for (const [, slug] of page.matchAll(/href="\/studio-os\/docs\/([^"#]+)/g)) {
      assert.ok(markup.has('/studio-os/docs/' + slug), slug);
    }
  }
});

test('mobile comparison uses the plan catalogue and explains local draft limits', async () => {
  const { planAllowance } = await import('../src/saas/signupIntent.js');
  const mobile = markup.get('/photography-business-management-app');
  for (const plan of STUDIO_PLANS) {
    assert.ok(mobile.includes(plan.name));
    assert.ok(mobile.includes(planAllowance(plan) + ' · ₹' + plan.monthlyAmount));
  }
  assert.match(mobile, /project-phone\.webp/);
  assert.match(mobile, /Drafts expire after seven days/);
  assert.match(mobile, /Signing out or switching studios removes them/);
});

test('the wedding example and downloadable quotation agree on services and instalments', async () => {
  const { readFile } = await import('node:fs/promises');
  const { quotationTemplate } = await import('../commercial-homepage/workflows.mjs');
  const quote = markup.get('/photography-quotations-invoices');
  assert.ok(quote.includes('href="' + quotationTemplate + '" download'));
  const rows = (await readFile(new URL('../commercial-homepage/photography-quotation.csv', import.meta.url), 'utf8'))
    .trim().split(/\r?\n/).map(line => line.split(',', 4));
  const items = rows.slice(7, 10).map(row => Number(row[2]) * Number(row[3]));
  const total = items.reduce((a, b) => a + b);
  const deposit = Number(rows[13][3]);
  const shoot = Number(rows[14][3]);
  assert.deepEqual([total, deposit, shoot, rows[15][3]], [60000, 20000, 25000, '=E15']);
  for (const amount of [...items, total, deposit, shoot, total - deposit, total - deposit - shoot]) {
    assert.ok(quote.includes('₹' + amount.toLocaleString('en-IN')), String(amount));
  }
});

test('the public Smart Link demo has a static phone preview before its interactive code loads', () => {
  const home = markup.get('/');
  assert.equal(home.match(/id="smart-link"/g)?.length, 1);
  const demo = home.split('id="smart-link"')[1].split('</section>')[0];
  assert.match(demo, /aria-label="Client Smart Link views"/);
  for (const label of ['Overview', 'Quote', 'Invoice', 'Payments', 'Delivery']) {
    assert.ok(demo.includes('>' + label + '</button>'), label);
  }
  assert.match(demo, /smartLink-phone\.webp/);
  assert.doesNotMatch(demo, /<iframe|\/quote\/|Tap the gift/);
});
