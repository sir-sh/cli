import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
const license = ['three', 'img-fx', 'react'].map(pkg =>
    readFileSync('node_modules/' + pkg + '/LICENSE', 'utf8')).join('\n');
await build({
    entryPoints: ['renderer.mjs'],
    outfile: '../../dashboard/butler.js',
    format: 'esm',
    bundle: true,
    minify: true,
    supported: { 'template-literal': false },
    banner: { js: '/* Generated from tools/butler. Run npm ci && npm run build there.\n' + license + '\n*/' },
});
