import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageFocusExtension } from '../../frontend/extensions/studio-focus/package.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const dev = process.argv.includes('--dev');
const output = join(root, 'dist', dev ? 'studio-focus-dev' : 'studio-focus');
const { files, zip } = await packageFocusExtension(dev ? 'http://127.0.0.1:5324' : undefined);
await mkdir(output, { recursive: true });
for (const [file, content] of Object.entries(files)) await writeFile(join(output, file), content);
await writeFile(output + '.zip', zip);
console.log(output + '.zip');
