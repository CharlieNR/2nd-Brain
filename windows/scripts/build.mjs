// Bundles the renderer (src/) into dist/ for Electron to load.
import { build } from 'esbuild';
import { cpSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
mkdirSync(dist, { recursive: true });
await build({
  entryPoints: [join(root, 'src', 'app.js')],
  bundle: true,
  format: 'iife',
  target: 'chrome130',
  minify: true,
  outfile: join(dist, 'app.js'),
  logLevel: 'warning',
});
cpSync(join(root, 'src', 'index.html'), join(dist, 'index.html'));
cpSync(join(root, 'src', 'styles.css'), join(dist, 'styles.css'));
cpSync(join(root, 'build', 'icon.png'), join(dist, 'icon.png'));
console.log('renderer built → dist/');
