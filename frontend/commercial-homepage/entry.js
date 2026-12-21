const assets = document.getElementById('studio-app-assets');
const path = location.pathname.replace(/\/+$/, '').toLowerCase();
const isHome = path === '' || path === '/studio-os' || path === '/index.html';

function runScript(source) {
  const script = document.createElement('script');
  for (const { name, value } of source.attributes) script.setAttribute(name, value);
  script.textContent = source.textContent;
  document.body.append(script);
}

async function openApp() {
  // While a host still falls back to the homepage, never retain its public
  // metadata for an unrecognised path or a private client document.
  document.head.querySelectorAll('link[rel="canonical"],meta[property^="og:"],meta[name^="twitter:"],meta[name="description"],script[type="application/ld+json"]').forEach(el => el.remove());
  const robots = document.head.querySelector('meta[name="robots"]');
  if (robots) robots.content = 'noindex, nofollow';
  document.title = 'Studio X OS';
  const root = document.getElementById('studio-home-root');
  root.replaceChildren();
  root.id = 'root';
  const styles = [];
  const scripts = [...assets.content.querySelectorAll('script')];
  for (const script of scripts) {
    if (!script.src || script.type !== 'module') continue;
    const preload = document.createElement('link');
    preload.rel = 'modulepreload';
    preload.href = script.src;
    if (script.hasAttribute('crossorigin')) preload.crossOrigin = script.crossOrigin;
    document.head.append(preload);
  }
  for (const source of assets.content.querySelectorAll('link')) {
    const link = source.cloneNode();
    if (link.rel === 'stylesheet') styles.push(new Promise(resolve => {
      link.onload = link.onerror = resolve;
    }));
    document.head.append(link);
  }
  await Promise.all(styles);
  for (const source of scripts) runScript(source);
  assets.remove();
}

if (isHome) {
  const module = document.querySelector('script[data-home]').dataset.home;
  assets.remove();
  // If the interactive tour fails to load, the document still contains links,
  // product information and pricing.
  import(module).catch(() => console.warn('Studio X OS tour unavailable.'));
} else {
  openApp();
}
