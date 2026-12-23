import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { quotationTemplate } from './workflows.mjs';
import { renderStudioPages } from './prerender.mjs';
import { openingHandsetSizes, openingImageSet } from '../src/saas/homeScreens.js';
import { transformDeploymentHtml } from '../src/saas/releaseConfig.js';
import { applyStudioSearchHead, studioRobots, studioSearchPages, studioSitemap } from './search.mjs';

const load = relative => readFile(new URL(relative, import.meta.url), 'utf8');
const fingerprint = text => createHash('sha256').update(text).digest('hex').slice(0, 16);

const workflowDocument = (shell, route, css) => applyStudioSearchHead(shell, route)
  .replace('</head>', () => '<style>' + css + '</style></head>')
  .replace('<div id="root"></div>', () => route.content);

// Commercial pages have public HTML. The private fallback loads the existing app.
export function commercialHomepage() {
  let commercial = false;
  let building = false;
  let showroomEntry, guideEntry, helpEntry;
  const showroomSource = '/src/saas/productHomepageIslands.jsx';
  return {
    name: 'commercial-homepage',
    async configureServer(server) {
      if (!commercial) return;
      const [css, template] = await Promise.all([load('./workflows.css'), load('./photography-quotation.csv')]);
      const shell = transformDeploymentHtml('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div></body></html>', server.config.env);
      server.middlewares.use((req, res, next) => {
        const path = req.url.split('?')[0].replace(/\/+$/, '');
        if (path === quotationTemplate) {
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Content-Disposition', 'attachment; filename="photography-quotation.csv"');
          return res.end(template);
        }
        const route = studioSearchPages.routes.find(item => item.template === 'workflow' && item.path === path);
        if (!route) return next();
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(workflowDocument(shell, route, css));
      });
    },
    enforce: 'post',
    configResolved(config) {
      commercial = config.env.VITE_STUDIO_DEPLOYMENT === 'commercial';
      building = config.command === 'build';
    },
    buildStart() {
      if (commercial && building) {
        showroomEntry = this.emitFile({
          type: 'chunk',
          id: fileURLToPath(new URL('..' + showroomSource, import.meta.url)),
          name: 'studio-product-mockups',
        });
        helpEntry = this.emitFile({
          type: 'chunk',
          id: fileURLToPath(new URL('../src/saas/ProductHelpPage.jsx', import.meta.url)),
          name: 'studio-help',
        });
        guideEntry = this.emitFile({
          type: 'chunk',
          id: fileURLToPath(new URL('../src/saas/productDocsStandalone.jsx', import.meta.url)),
          name: 'studio-guides',
        });
      }
    },
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        if (!commercial) return;
        const [snapshot, entry, css] = await Promise.all([load('./homepage.html'), load('./entry.js'), load('./workflows.css')]);
        const showroom = this.getFileName(showroomEntry);
        const docs = this.getFileName(guideEntry);
        const pageAssets = (entry, scripts = true) => {
          const styles = new Set(), visited = new Set();
          const visit = file => {
            const chunk = bundle[file];
            if (chunk?.type !== 'chunk' || visited.has(file)) return;
            visited.add(file);
            for (const path of chunk.imports) visit(path);
            for (const path of chunk.viteMetadata?.importedCss || []) styles.add(path);
          };
          visit(entry);
          return [
            ...[...styles].map(path => `<link rel="stylesheet" href="/${path}">`),
            ...(scripts ? [...visited] : []).map(path => `<link rel="modulepreload" href="/${path}">`),
          ].join('\n');
        };
        const imageSources = openingImageSet('overview', 'phone', true);
        const showroomLinks = [
          `<link rel="preload" as="image" imagesrcset="${imageSources}" imagesizes="${openingHandsetSizes}" fetchpriority="high">`,
          pageAssets(showroom),
        ].join('\n');
        const { home, appShell, routes } = studioSearchPages;
        const markup = await renderStudioPages(studioSearchPages);
        // Vite's SSR loader returns source paths for non-inline imported images.
        // Use the exact same fingerprinted URLs as the browser bundle.
        const assetPaths = new Map();
        for (const output of Object.values(bundle)) {
          for (const path of output.originalFileNames ?? []) assetPaths.set('/' + path, '/' + output.fileName);
        }
        for (const [url, body] of markup) {
          markup.set(url, body.replace(/"[/]src[/][^"]+"/g, source => {
            const path = assetPaths.get(source.slice(1, -1));
            if (!path) this.error('Unresolved public image on ' + url + ' ' + source);
            return '"' + path + '"';
          }));
        }
        const page = applyStudioSearchHead(transformDeploymentHtml(snapshot, { VITE_STUDIO_DEPLOYMENT: 'commercial' }), home)
          .replace(/<meta name="theme-color"[^>]*>/, '<meta name="theme-color" content="#ffffff">')
          .replace(/(<div id="studio-home-root">)\s*<main class="home-fallback">[\s\S]*?<\/main>\s*(<\/div>)/,
            (_fallback, open, close) => open + markup.get(home.path) + close)
          .replace('</head>', () => showroomLinks + '</head>');
        const entryPath = `assets/commercial-entry-${fingerprint(entry)}.js`;
        const emit = (fileName, source) => this.emitFile({ type: 'asset', fileName, source });
        emit(entryPath, entry);
        emit('studio-os/index.html', page.replace('</body>', () => `<script type="module" src="/${showroom}"></script></body>`));
        emit('robots.txt', studioRobots());
        emit('sitemap.xml', studioSitemap());
        emit(quotationTemplate.slice(1), await load('./photography-quotation.csv'));

        const index = bundle['index.html'];
        const assets = [];
        const viteTags = /<script\b[^>]*\btype="module"[^>]*\bsrc="[^"]+"[^>]*><\/script>|<link\b[^>]*\brel="(?:modulepreload|stylesheet)"[^>]*>/g;
        const shell = String(index.source).replace(viteTags, tag => { assets.push(tag); return ''; });
        if (!assets.some(tag => tag.startsWith('<script'))) this.error('The commercial app entry is missing from the Vite build.');
        const appEntry = `<template id="studio-app-assets">${assets.join('\n')}</template>
    <script type="module" src="/${entryPath}" data-home="/${showroom}"></script>`;
        // Deep links do not need the homepage routing shim or deferred assets.
        emit('studio-app.html', applyStudioSearchHead(String(index.source), appShell));
        emit('_redirects', '/* /studio-app.html 200\n');
        // Public guides use their standalone search and screenshot controls.
        // No workspace boot, authentication check or admin CSS is needed.
        const guideShell = shell
          .replace(/<link rel="preload" as="font"[^>]*>/g, '')
          .replace('<meta name="theme-color" content="#ffffff" />', '<meta name="theme-color" content="#111213">')
          .replace('</head>', () => pageAssets(docs) + '<style>body{margin:0;background:#111213;color:#f0f0f1}</style></head>')
          .replace('</body>', () => `<script type="module" src="/${docs}"></script></body>`);
        // Help and policy pages only contain text and links, so need just CSS.
        const helpShell = shell.replace('</head>', () => pageAssets(this.getFileName(helpEntry), false) + '</head>');
        for (const route of routes) {
          const file = (route.servedAt ?? route.path).slice(1) + '/index.html';
          if (route.template === 'workflow') {
            emit(file, workflowDocument(shell, route, css));
            continue;
          }
          const template = route.template === 'guide' ? guideShell : route.template === 'help' ? helpShell : String(index.source);
          const html = applyStudioSearchHead(template, route);
          const body = markup.get(route.path);
          emit(file, body ? html.replace('<div id="root"></div>', () => `<div id="root">${body}</div>`) : html);
        }
        // The root keeps the independent homepage fast and still supports hosts
        // that temporarily use index.html as their SPA fallback.
        index.source = page.replace('</body>', () => appEntry + '</body>');
      },
    },
  };
}
