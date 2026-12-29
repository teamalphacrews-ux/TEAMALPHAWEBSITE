'use strict';

// Standalone rehearsal bundle. No Vite environment, public directory copy,
// service worker, backend, or connection to a StudioXOS deployment.
const fs = require('node:fs');
const path = require('node:path');
const frontend = path.resolve(__dirname, '../../frontend');
const output = path.join(frontend, '.vite/whatsapp-review');
const branch = 'feature/studioxos-whatsapp-cloud-api';
const files = ['icon.png', 'index.html', 'review.css', 'review.js'];
const appInputs = new Set([
  'whatsapp-review.jsx', 'whatsapp-review.css',
  'src/admin/components/integrations/MetaComposer.jsx',
  'src/admin/components/integrations/metaComposer.css',
  'src/admin/pages/whatsappInbox.css', 'src/utils/metaCommercial.js', 'src/utils/metaInbox.js',
]);
const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex,nofollow,noarchive">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>StudioXOS · WhatsApp review rehearsal</title>
<link rel="icon" type="image/png" href="/icon.png">
<link rel="stylesheet" href="/review.css">
<script src="/review.js" defer></script>
</head><body><div id="root"></div></body></html>
`;

function checkBranch(name) {
  if (name !== undefined && name !== branch) throw new Error('Reviewer build requires the WhatsApp feature branch.');
}

// This guard catches accidental integrations. The page CSP enforces isolation
// at runtime. React embeds namespace identifiers and diagnostic strings.
function checkBundle(text) {
  const source = text.replaceAll('https://react.dev/errors/', '').replace(/http:\/\/www\.w3\.org\/(?:2000\/svg|1998\/Math\/MathML|1999\/xlink|XML\/1998\/namespace)/g, '');
  if (/(?:https?|wss?):\/\/|["'` ]\/\/[a-z0-9]|\/api\/|\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|WebTransport|sendBeacon|RTCPeerConnection|localStorage|sessionStorage|indexedDB|caches|cookie|serviceWorker|importScripts)\b|\bimport\s*\(|sourceMappingURL|@import|\burl\s*\(/.test(source))
    throw new Error('Reviewer bundle contains networking, storage, or an external asset.');
}

function compile() {
  checkBranch(process.env.RENDER_GIT_BRANCH);
  const esbuild = require(path.join(frontend, 'node_modules/esbuild'));
  const lock = require(path.join(frontend, 'package-lock.json'));
  if (esbuild.version !== lock.packages['node_modules/esbuild'].version)
    throw new Error('Install the locked frontend build tools.');
  const result = esbuild.buildSync({
    absWorkingDir: frontend, entryPoints: ['whatsapp-review.jsx'], outfile: 'review.js',
    platform: 'browser', format: 'iife', jsx: 'automatic', bundle: true, treeShaking: true,
    minify: true, sourcemap: false, legalComments: 'none', write: false, metafile: true,
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  });
  for (const [name, input] of Object.entries(result.metafile.inputs)) {
    if (!appInputs.has(name) && name !== '<define:import.meta.env>' &&
        !/^node_modules\/(react|react-dom|scheduler|lucide-react)\//.test(name))
      throw new Error('Unexpected reviewer dependency: ' + name);
    if (input.imports.some(i => i.kind === 'dynamic-import')) throw new Error('Dynamic imports are disabled.');
  }
  const assets = {
    'index.html': html,
    'icon.png': fs.readFileSync(path.join(frontend, 'public/assets/studio-x-os/favicon-pack-20261104.png')),
  };
  for (const file of result.outputFiles) {
    const name = path.relative(frontend, file.path);
    if (!['review.js', 'review.css'].includes(name) || result.metafile.outputs[name].imports.length)
      throw new Error('Unexpected reviewer asset.');
    checkBundle(file.text);
    assets[name] = file.contents;
  }
  if (Object.keys(assets).sort().join() !== files.join()) throw new Error('Incomplete reviewer bundle.');
  return assets;
}

function publish(assets) {
  fs.mkdirSync(output, { recursive: true });
  if (fs.realpathSync(output) !== fs.realpathSync(frontend) + '/.vite/whatsapp-review' ||
      fs.readdirSync(output, { withFileTypes: true }).some(f => !f.isFile() || !files.includes(f.name)))
    throw new Error('Unsafe or unexpected files in reviewer output.');
  for (const name of files) fs.writeFileSync(path.join(output, name), assets[name]);
}

if (require.main === module) publish(compile());
module.exports = { compile, checkBranch, checkBundle };
