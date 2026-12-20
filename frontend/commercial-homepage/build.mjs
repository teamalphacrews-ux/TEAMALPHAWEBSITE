import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { openingHandsetSizes, openingImageSet } from '../src/saas/homeScreens.js';
import { transformDeploymentHtml } from '../src/saas/releaseConfig.js';

const load = relative => readFile(new URL(relative, import.meta.url), 'utf8');
const fingerprint = text => createHash('sha256').update(text).digest('hex').slice(0, 16);

// Render serves index.html for unknown paths. Keep the built app entry intact
// for deep links and deliver the independently authored homepage only at home.
export function commercialHomepage() {
  let commercial = false;
  let showroomEntry;
  const showroomSource = '/src/saas/productHomepageIslands.jsx';
  return {
    name: 'commercial-homepage',
    apply: 'build',
    enforce: 'post',
    configResolved(config) { commercial = config.env.VITE_STUDIO_DEPLOYMENT === 'commercial'; },
    buildStart() {
      if (commercial) {
        showroomEntry = this.emitFile({
          type: 'chunk',
          id: fileURLToPath(new URL('..' + showroomSource, import.meta.url)),
          name: 'studio-product-mockups',
        });
      }
    },
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        if (!commercial) return;
        const [snapshot, entry] = await Promise.all([load('./homepage.html'), load('./entry.js')]);
        const showroom = this.getFileName(showroomEntry);
        const styles = new Set(), visited = new Set();
        const collectAssets = file => {
          const chunk = bundle[file];
          if (chunk?.type !== 'chunk' || visited.has(file)) return;
          visited.add(file);
          for (const path of chunk.imports) collectAssets(path);
          for (const path of chunk.viteMetadata?.importedCss || []) styles.add(path);
        };
        collectAssets(showroom);
        const imageSources = openingImageSet('overview', 'phone', true);
        const showroomLinks = [
          `<link rel="preload" as="image" imagesrcset="${imageSources}" imagesizes="${openingHandsetSizes}" fetchpriority="high">`,
          ...[...styles].map(path => `<link rel="stylesheet" href="/${path}">`),
          ...[...visited].map(path => `<link rel="modulepreload" href="/${path}">`),
        ].join('\n');
        const page = transformDeploymentHtml(snapshot, { VITE_STUDIO_DEPLOYMENT: 'commercial' })
          .replace(/<meta name="theme-color"[^>]*>/, '<meta name="theme-color" content="#ffffff">')
          .replace('</head>', () => showroomLinks + '</head>')
          .replace('</body>', () => `<script type="module" src="/${showroom}"></script></body>`);
        const homePath = `assets/commercial-home-${fingerprint(page)}.html`;
        const entryPath = `assets/commercial-entry-${fingerprint(entry)}.js`;
        this.emitFile({ type: 'asset', fileName: homePath, source: page });
        this.emitFile({ type: 'asset', fileName: entryPath, source: entry });

        const index = bundle['index.html'];
        const assets = [];
        const viteTags = /<script\b[^>]*\btype="module"[^>]*\bsrc="[^"]+"[^>]*><\/script>|<link\b[^>]*\brel="(?:modulepreload|stylesheet)"[^>]*>/g;
        const shell = String(index.source).replace(viteTags, tag => { assets.push(tag); return ''; });
        if (!assets.some(tag => tag.startsWith('<script'))) this.error('The commercial app entry is missing from the Vite build.');
        // Keep deep links in the app shell and avoid a second document request on home.
        const homeDocument = JSON.stringify(page).replace(/</g, '\\u003c');
        index.source = shell.replace('</body>', () => `<template id="studio-app-assets">${assets.join('\n')}</template>
    <script type="application/json" id="studio-home-document">${homeDocument}</script>
    <script type="module" src="/${entryPath}"></script>
    <noscript><a href="/${homePath}">Explore Studio X OS</a></noscript></body>`);
      },
    },
  };
}
