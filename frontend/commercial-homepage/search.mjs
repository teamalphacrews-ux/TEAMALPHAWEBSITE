import { guidesForDeployment } from '../src/saas/productDocsContent.js';
import { productPolicies } from '../src/saas/productPolicies.js';
import { PRODUCT_SUPPORT, PRODUCT_HELP_LINKS } from '../src/saas/productLinks.js';
import { STUDIO_PLANS } from '../src/saas/signupIntent.js';
import { PRODUCT_METADATA } from '../src/saas/releaseConfig.js';
import { PRODUCT_SCREENSHOTS } from '../src/saas/productScreenshotCatalog.js';
import { guideMetadata } from '../src/saas/guideSearch.js';
import { homeImage } from '../src/saas/homeScreens.js';
import { pricingContent } from './pricingPage.mjs';
import { workflowContent, workflows } from './workflows.mjs';

const origin = 'https://studioxos.com';
const guideRoot = '/studio-os/docs';
const sample = (key, alt) => ({ src: homeImage(key, 'desktop', 'vision'), alt, width: 2160, height: 1350 });
const overview = sample('overview', 'Studio X OS overview showing sample enquiries, booked projects, events and tasks.');
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const withTitle = title => title + ' · Studio X OS';

const home = {
  path: '/',
  title: PRODUCT_METADATA.title,
  description: PRODUCT_METADATA.description,
};

const features = workflows.map(page => ({
  path: page.path, title: withTitle(page.title), description: page.description, label: page.label,
  template: 'workflow', image: sample(page.screen, page.alt), content: workflowContent(page, escape),
}));

const pricingCalculator = {
  path: '/photography-pricing-calculator',
  label: 'Photography pricing calculator',
  title: withTitle('Free Photography Pricing & Profit Calculator in INR'),
  description: 'Calculate your photography package price, total costs and profit margin in rupees. Try a wedding example with crew, editing, album and travel costs. No login.',
  template: 'workflow', calculator: true, content: pricingContent(),
  image: sample('finance', 'Sample studio booking payments in Studio X OS.'),
};

const guideIndex = {
  path: guideRoot, label: 'Guides', template: 'guide',
  ...guideMetadata(),
};

function guideImage(guide) {
  const shot = guide.sections.find(section => section.screenshot)?.screenshot;
  const capture = PRODUCT_SCREENSHOTS[shot?.id];
  if (!capture?.light?.desktop) return overview;
  return { src: capture.light.desktop, alt: shot.alt || capture.alt, width: capture.width, height: capture.height };
}

const guidePages = guidesForDeployment(true).map(guide => ({
  path: guideRoot + '/' + encodeURIComponent(guide.slug), label: guide.title, template: 'guide',
  ...guideMetadata(guide), image: guideImage(guide),
}));

const helpPages = [
  ...Object.entries(productPolicies).map(([slug, policy]) => ({
    path: PRODUCT_HELP_LINKS[slug], label: policy.title, template: 'help', slug,
    title: withTitle(policy.title), description: policy.intro,
  })),
  {
    path: PRODUCT_HELP_LINKS.support, label: 'Contact support', template: 'help', slug: 'support',
    title: withTitle(PRODUCT_SUPPORT.title),
    description: 'Get help signing in, finding projects and invoices, opening a Client Smart Link or checking your subscription. Contact Studio X OS by email or phone.',
  },
];

const privatePages = [
  ['/admin', 'Studio workspace'],
  ['/auth', 'Sign in'],
  ['/platform', 'Platform sign in'],
  ['/signup', 'Create a studio'],
  ['/studio-os/login', 'Sign in'],
  ['/studio-os/forgot-password', 'Recover your account'],
  ['/studio-os/reset-password', 'Reset your password'],
  ['/studio-os/auth/callback', 'Opening your studio'],
].map(([path, title]) => ({ path, title: withTitle(title) }));

const indexed = [home, ...features, pricingCalculator, guideIndex, ...guidePages, ...helpPages];
const aliases = [guideIndex, ...guidePages, ...helpPages].map(page => ({ ...page, servedAt: page.path.slice('/studio-os'.length) }));

export const studioSearchPages = {
  home,
  appShell: { title: 'Studio X OS' },
  routes: [...indexed.slice(1), ...aliases, ...privatePages],
};

export const studioSitemap = () => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${indexed.map(page => `  <url><loc>${escape(origin + page.path)}</loc></url>`).join('\n')}
</urlset>
`;

export const studioRobots = () => `User-agent: *
Allow: /
Sitemap: ${origin}/sitemap.xml
`;

const provider = { '@id': origin + '/#organization' };
const homeSchema = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization', ...provider, name: 'Studio X OS', url: origin + '/',
      logo: origin + '/assets/studio-x-os/symbol-color-768-20261108.webp',
      contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: PRODUCT_SUPPORT.email, telephone: PRODUCT_SUPPORT.phone },
    },
    { '@type': 'WebSite', '@id': origin + '/#website', url: origin + '/', name: 'Studio X OS', alternateName: 'StudioXOS', publisher: provider },
    {
      '@type': 'SoftwareApplication', '@id': origin + '/#app', publisher: provider,
      name: 'Studio X OS', url: origin + '/', description: home.description,
      applicationCategory: 'BusinessApplication', operatingSystem: 'Web', image: origin + overview.src,
      offers: STUDIO_PLANS.map(plan => ({
        '@type': 'Offer', name: plan.name, price: plan.monthlyAmount, priceCurrency: plan.currency,
        url: origin + '/#plans',
        priceSpecification: { '@type': 'UnitPriceSpecification', price: plan.monthlyAmount, priceCurrency: plan.currency, unitText: 'month' },
      })),
    },
  ],
};

function breadcrumbs(page) {
  const trail = [{ path: '/', label: 'Studio X OS' }];
  if (page.path.startsWith(guideRoot + '/')) trail.push(guideIndex);
  trail.push(page);
  return {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: trail.map(({ label, path }, i) => ({ '@type': 'ListItem', position: i + 1, name: label, item: origin + path })),
  };
}

export function applyStudioSearchHead(html, page) {
  const stripped = html
    .replace(/<title>[^<]*<\/title>/i, '')
    .replace(/<meta\b(?=[^>]*(?:name|property)=["'](?:description|robots|og:[^"']+|twitter:[^"']+)["'])[^>]*>\s*/gi, '')
    .replace(/<link\b(?=[^>]*rel=["']canonical["'])[^>]*>\s*/gi, '');
  const tags = [`<title>${escape(page.title)}</title>`];
  if (page.description) {
    const url = origin + page.path;
    const image = page.image || overview;
    tags.push(`<link rel="canonical" href="${escape(url)}">`);
    const social = [
      ['og:type', 'website'], ['og:site_name', 'Studio X OS'], ['og:title', page.title], ['og:description', page.description],
      ['og:url', url], ['og:image', origin + image.src], ['og:image:type', 'image/webp'], ['og:image:width', image.width],
      ['og:image:height', image.height], ['og:image:alt', image.alt], ['og:locale', 'en_IN'],
    ];
    tags.push(...social.map(([name, value]) => `<meta property="${name}" content="${escape(value)}">`));
    tags.push(`<meta name="description" content="${escape(page.description)}">`, '<meta name="twitter:card" content="summary_large_image">',
      '<meta name="robots" content="max-image-preview:large">');
    const schema = page === home ? homeSchema : breadcrumbs(page);
    tags.push(`<script type="application/ld+json">${JSON.stringify(schema).replaceAll('<', '\\u003c')}</script>`);
  } else {
    tags.push('<meta name="robots" content="noindex, nofollow">');
  }
  return stripped.replace('</head>', () => tags.join('\n') + '\n</head>');
}
