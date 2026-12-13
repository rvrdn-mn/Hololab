// Prepares dist/ for publishing as a hosted page: the host does not serve .glb files, so each
// library model is rewritten as model.gltf.json (buffer in base64), and a page fragment plus
// the list of files to publish are written out.
// Run after `npx vite build`: node scripts/build-hosted.mjs
import { readdirSync, readFileSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
const DIST = new URL('../dist/', import.meta.url).pathname;
const walk = (dir) => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
for (const file of walk(join(DIST, 'library')).filter((f) => f.endsWith('.glb'))) {
  const buf = readFileSync(file);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binLen = buf.readUInt32LE(20 + jsonLen);
  const bin = buf.subarray(28 + jsonLen, 28 + jsonLen + binLen);
  gltf.buffers[0].uri = `data:application/octet-stream;base64,${bin.subarray(0, gltf.buffers[0].byteLength).toString('base64')}`;
  writeFileSync(file.replace(/model\.glb$/, 'model.gltf.json'), JSON.stringify(gltf));
  rmSync(file);
}
const html = readFileSync(join(DIST, 'studio.html'), 'utf8');
const css = /href="\.\/(assets\/[^"]+\.css)"/.exec(html)[1];
const js = /src="\.\/(assets\/[^"]+\.js)"/.exec(html)[1];
writeFileSync(join(DIST, 'page.html'), `<title>Holo Lab Studio</title>\n<link rel="stylesheet" href="${css}">\n<div id="studio"></div>\n<script type="module" src="${js}"></script>\n`);
const files = Object.fromEntries(
  walk(DIST)
    .map((f) => relative(DIST, f))
    .filter((p) => !['studio.html', 'page.html', 'files.json'].includes(p))
    .map((p) => [p, p]),
);
writeFileSync(join(DIST, 'files.json'), JSON.stringify(files));
console.log(`${Object.keys(files).length} files`);
