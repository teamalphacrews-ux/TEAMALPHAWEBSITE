// The GitHub upload channel accepts small binaries. Only the original files go to Vite.
// After replacing a listed file under public/, run npm run media:pack and commit media/.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const assets = fileURLToPath(new URL('../public/assets/studio-x-os/', import.meta.url));
const folder = fileURLToPath(new URL('./media/', import.meta.url));
const manifest = join(folder, 'manifest.json');
const { partSize, files } = JSON.parse(readFileSync(manifest, 'utf8'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const part = i => join(folder, 'part-' + String(i).padStart(3, '0') + '.bin');
const output = file => join(assets, file.name);

if (!Number.isInteger(partSize) || partSize < 1 || partSize > 2097152 || !files.length) {
  throw new Error('Invalid homepage media manifest');
}
for (const file of files) {
  if (file.name !== 'film/studio-x-os-showreel-v2.mp4' &&
      !/^screens\/home-vision-20261223\/[A-Za-z0-9_-]+\.(?:webp|mp4)$/.test(file.name)) {
    throw new Error('Invalid homepage media path');
  }
}

function pack() {
  const bytes = Buffer.concat(files.map(file => {
    const data = readFileSync(output(file));
    file.length = data.length;
    file.sha256 = digest(data);
    return data;
  }));
  const keep = new Set();
  for (let offset = 0; offset < bytes.length; offset += partSize) {
    const target = part(offset / partSize);
    writeFileSync(target, bytes.subarray(offset, offset + partSize));
    keep.add(target);
  }
  writeFileSync(manifest, JSON.stringify({ partSize, files }, null, 2) + '\n');
  for (const name of readdirSync(folder)) {
    if (/^part-\d+\.bin$/.test(name) && !keep.has(join(folder, name))) unlinkSync(join(folder, name));
  }
}

function restore() {
  const length = files.reduce((total, file) => total + file.length, 0);
  const bytes = Buffer.concat(Array.from({ length: Math.ceil(length / partSize) }, (_, i) => readFileSync(part(i))));
  if (bytes.length !== length) throw new Error('Incorrect homepage media length');
  let offset = 0;
  const missing = [];
  for (const file of files) {
    const data = bytes.subarray(offset, offset + file.length);
    offset += file.length;
    if (digest(data) !== file.sha256) throw new Error('Homepage media checksum failed for ' + file.name);
    const path = output(file);
    if (!existsSync(path)) missing.push({ path, data });
    else if (!data.equals(readFileSync(path))) {
      throw new Error(file.name + ' changed. Run npm run media:pack to keep it, or remove the generated file to restore it.');
    }
  }
  // Check the whole bundle before writing anything. Never expose partial files.
  for (const { path, data } of missing) {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = path + '.' + process.pid + '.tmp';
    writeFileSync(tmp, data);
    renameSync(tmp, path);
  }
}

if (process.argv[2] === 'pack') pack();
else restore();
