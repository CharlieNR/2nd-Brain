// Bundles the Appwrite Function into dist/function/{index.js,package.json} and dist/function.tar.gz
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist', 'function');
rmSync(join(root, 'dist'), { recursive: true, force: true });
mkdirSync(out, { recursive: true });

await build({
  entryPoints: [join(root, 'src', 'appwrite-main.ts')],
  outfile: join(out, 'index.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  // Some bundled CJS deps call require(); give ESM output a real require.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  legalComments: 'none',
});
writeFileSync(join(out, 'package.json'), JSON.stringify({ name: 'second-brain-mcp', type: 'module', main: 'index.js' }, null, 2));
execFileSync('tar', ['-czf', join(root, 'dist', 'function.tar.gz'), '-C', out, '.']);
console.log('Built dist/function.tar.gz');
