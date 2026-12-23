import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { createServer } from 'vite';

export async function workflowAppearance(loader) {
  const { VisionAppearance } = await loader.ssrLoadModule('/src/saas/VisionAppearance.jsx');
  return renderToStaticMarkup(createElement(VisionAppearance));
}

// Compile the actual public React components once at build time. This Vite
// module loader has no HTTP listener and never opens a dashboard or API session.
export async function renderStudioPages({ home, routes }) {
  const loader = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: false,
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    esbuild: { jsx: 'automatic' },
    define: { 'import.meta.env.VITE_STUDIO_DEPLOYMENT': '"commercial"' },
  });
  try {
    const component = async name => (await loader.ssrLoadModule('/src/saas/' + name + '.jsx')).default;
    const [Home, Docs, Help] = await Promise.all(['ProductHome', 'ProductDocs', 'ProductHelpPage'].map(component));
    const render = (View, props) => renderToStaticMarkup(createElement(View, props));
    const appearance = await workflowAppearance(loader);
    const html = new Map([[home.path, renderToString(createElement(Home))]]);
    for (const page of routes) {
      if (page.servedAt || !page.description) continue;
      if (page.template === 'guide') html.set(page.path, render(Docs, { pathname: page.path }));
      else if (page.template === 'help') html.set(page.path, render(Help, { page: page.slug, homeHref: '/' }));
      else if (page.template === 'workflow') html.set(page.path, page.content.replace('<!--appearance-->', appearance));
      else html.set(page.path, page.content);
    }
    return html;
  } finally {
    await loader.close();
  }
}
