// Bundles the game and three.js into ONE html file that opens with a double-click,
// no server needed: dist/pixel-quarry.html
// Usage: npm install && npm run build:single
import { build } from 'esbuild';
import fs from 'node:fs';

const result = await build({
  entryPoints: ['src/main.js'], bundle: true, format: 'esm', minify: true, write: false, target: 'es2020',
});
const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
let html = fs.readFileSync('index.html', 'utf8');
html = html.replace(/<script type="importmap">[\s\S]*?<\/script>\n?/, '');
html = html.replace('<script type="module" src="./src/main.js"></script>', () => `<script type="module">${js}</script>`);
fs.mkdirSync('dist', { recursive: true });
fs.writeFileSync('dist/pixel-quarry.html', html);
console.log(`dist/pixel-quarry.html written (${(html.length / 1024).toFixed(0)} KB)`);
