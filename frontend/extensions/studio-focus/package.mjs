import { readFile } from 'node:fs/promises';
import { strToU8, zipSync } from 'fflate';

const filename = 'studio-focus.zip';
const read = path => readFile(new URL(path, import.meta.url));

// Use an explicit allowlist so tests, dev tooling and environment files never ship.
export async function packageFocusExtension(previewOrigin) {
  const manifest = JSON.parse(await read('manifest.json'));
  if (previewOrigin) {
    if (!/^http:\/\/(localhost|127\.0\.0\.1):\d{1,5}$/.test(previewOrigin)) throw new Error('Expected loopback origin');
    manifest.name += ' (local preview)';
    manifest.externally_connectable.matches = [new URL(previewOrigin).origin.replace(/:\d+$/, '') + '/*'];
  }
  // Chrome match patterns allow all ports. Narrow the message sender to this exact origin in the worker.
  const origin = previewOrigin || 'https://studioxos.com';
  const files = {
    'manifest.json': strToU8(JSON.stringify(manifest, null, 2) + '\n'),
    'origin.mjs': strToU8('export default ' + JSON.stringify(origin) + ';\n'),
    'icon.png': await read('../../public/assets/studio-x-os/favicon-pack-20261104.png'),
  };
  for (const file of ['worker.js', 'focus.mjs', 'popup.html', 'popup.js']) files[file] = await read(file);
  const zip = zipSync(files, { mtime: new Date(2000, 0, 1) });
  return { zip, files };
}

export function studioFocusDownload() {
  let commercial;
  return {
    name: 'studio-focus-download',
    configResolved(config) {
      commercial = config.env.VITE_STUDIO_DEPLOYMENT === 'commercial';
    },
    configureServer(server) {
      if (!commercial) return;
      server.middlewares.use(async (req, res, next) => {
        if (req.url.split('?')[0] !== '/' + filename || !['GET', 'HEAD'].includes(req.method)) return next();
        const { localPort, remoteAddress } = req.socket;
        if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress) ||
          !['127.0.0.1:' + localPort, 'localhost:' + localPort].includes(req.headers.host)) {
          res.statusCode = 404;
          return res.end();
        }
        try {
          const { zip } = await packageFocusExtension('http://' + req.headers.host);
          res.setHeader('Content-Type', 'application/zip');
          res.setHeader('Content-Disposition', 'attachment; filename="' + filename + '"');
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Content-Length', zip.byteLength);
          res.end(req.method === 'HEAD' ? undefined : zip);
        } catch (error) { next(error); }
      });
    },
    async generateBundle() {
      if (commercial) this.emitFile({ type: 'asset', fileName: filename, source: (await packageFocusExtension()).zip });
    },
  };
}
