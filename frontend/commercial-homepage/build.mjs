import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const load = relative => readFile(new URL(relative, import.meta.url), 'utf8');
const fingerprint = text => createHash('sha256').update(text).digest('hex').slice(0, 16);

// Render serves index.html for unknown paths. Keep the built app entry intact
// for deep links and deliver the independently authored homepage only at home.
export function commercialHomepage() {
  let commercial = false;
  let clientCaptureEntry;
  const captureSource = '/src/saas/productClientCaptureStandalone.jsx';
  const captureCSS = '/src/saas/productClientCapture.css';
  return {
    name: 'commercial-homepage',
    apply: 'build',
    enforce: 'post',
    configResolved(config) { commercial = config.env.VITE_STUDIO_DEPLOYMENT === 'commercial'; },
    buildStart() {
      if (commercial) {
        clientCaptureEntry = this.emitFile({
          type: 'chunk',
          id: fileURLToPath(new URL('..' + captureSource, import.meta.url)),
          name: 'client-smart-link-tour',
        });
      }
    },
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        if (!commercial) return;
        const [snapshot, typography, surfaces, handset, phoneCapabilities, entry, explorerStyles, explorer, viewerStyles, viewer] = await Promise.all([
          load('./homepage.html'), load('../src/styles/urbanist.css'),
          load('../src/saas/commercialPublicSurface.css'), load('../src/saas/productHandset.css'),
          load('./phoneCapabilities.js'), load('./entry.js'),
          load('../src/saas/productScreenExplorer.css'), load('../src/saas/productScreenExplorer.js'),
          load('../src/saas/productImageViewer.css'), load('../src/saas/productImageViewer.js'),
        ]);
        const clientStyles = await load('..' + captureCSS);
        const clientStylePath = 'assets/client-smart-link-tour-' + fingerprint(clientStyles) + '.css';
        this.emitFile({ type: 'asset', fileName: clientStylePath, source: clientStyles });
        const phoneLayouts = await Promise.all(['Chapters', 'Hero', 'Galleries', 'Closing'].map(part =>
          load(`../src/saas/productPhone${part}.css`)
        ));
        const connections = await load('../src/saas/productPhoneConnections.js');
        const page = snapshot
          .replace(captureSource, () => '/' + this.getFileName(clientCaptureEntry))
          .replace(captureCSS, () => '/' + clientStylePath)
          .replace('</head>', () => `<style>${typography}\n${surfaces}\n${handset}\n${explorerStyles}\n${viewerStyles}\n${phoneLayouts.join('\n')}</style></head>`)
          .replace('</body>', () => `<script>${phoneCapabilities}</script>
<script type="module">${connections}\nmountPhoneConnections(document.getElementById('integrations'));</script>
<script type="module">${explorer}\nmountScreenExplorer(document.querySelector('.sos-screen-preview'));</script>
<script type="module">${viewer}\nmountProductImageViewer(document.querySelector('.sos-product'));</script></body>`);
        const homePath = `assets/commercial-home-${fingerprint(page)}.html`;
        const entryPath = `assets/commercial-entry-${fingerprint(entry)}.js`;
        this.emitFile({ type: 'asset', fileName: homePath, source: page });
        this.emitFile({ type: 'asset', fileName: entryPath, source: entry });

        const index = bundle['index.html'];
        const assets = [];
        const viteTags = /<script\b[^>]*\btype="module"[^>]*\bsrc="[^"]+"[^>]*><\/script>|<link\b[^>]*\brel="(?:modulepreload|stylesheet)"[^>]*>/g;
        const shell = String(index.source).replace(viteTags, tag => { assets.push(tag); return ''; });
        if (!assets.some(tag => tag.startsWith('<script'))) this.error('The commercial app entry is missing from the Vite build.');
        index.source = shell.replace('</body>', () => `<template id="studio-app-assets" data-home="/${homePath}">${assets.join('\n')}</template>
    <script type="module" src="/${entryPath}"></script>
    <noscript><a href="/${homePath}">Explore Studio X OS</a></noscript></body>`);
      },
    },
  };
}
