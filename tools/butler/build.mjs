import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
const license = readFileSync('node_modules/three/LICENSE', 'utf8');
await build({
    entryPoints: ['renderer.mjs'],
    outfile: '../../dashboard/butler.js',
    format: 'esm',
    bundle: true,
    minify: true,
    supported: { 'template-literal': false },
    banner: { js: '/* Generated from tools/butler. Run npm ci && npm run build there.\n' + license + '\n*/' },
});
