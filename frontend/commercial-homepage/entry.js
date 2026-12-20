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
  document.getElementById('studio-home-document')?.remove();
}

function openHome() {
  const source = JSON.parse(document.getElementById('studio-home-document').textContent);
  const page = new DOMParser().parseFromString(source, 'text/html');
  if (!page.querySelector('#studio-home-root')) throw new Error('Homepage unavailable');
  const scripts = [...page.querySelectorAll('script:not([type="application/json"])')];
  for (const script of scripts) script.remove();
  document.documentElement.replaceChildren(document.adoptNode(page.head), document.adoptNode(page.body));
  for (const script of scripts) runScript(script);
}

if (isHome) {
  try {
    openHome();
  } catch {
    const retry = document.createElement('a');
    retry.href = location.href;
    retry.textContent = 'Reload the Studio X OS homepage';
    document.getElementById('root')?.replaceChildren(retry);
  }
} else {
  openApp();
}
