// Bundles the app into site/ and copies the PDF.js worker next to it.
import { build } from 'esbuild';
import { copyFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const pdfjsDir = dirname(require.resolve('pdfjs-dist/package.json'));

await build({
  entryPoints: ['src/app.js'],
  bundle: true,
  format: 'esm',
  minify: true,
  target: 'es2022',
  outfile: 'site/app.js',
  legalComments: 'linked',
  logLevel: 'info',
  tsconfigRaw: {}, // don't pick up a tsconfig.json from a parent folder
});
copyFileSync(join(pdfjsDir, 'build', 'pdf.worker.min.mjs'), 'site/pdf.worker.min.mjs');
console.log('copied pdf.worker.min.mjs');
