// Builds dist-file/measure.html: tests/measure.ts plus the given photos, all in one file.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';

const photos = process.argv.slice(2);
await build({
  configFile: false,
  logLevel: 'warn',
  build: { outDir: 'dist-file/measure', emptyOutDir: true, lib: { entry: 'tests/measure.ts', formats: ['iife'], name: 'M', fileName: () => 'm.js' } },
});
const packed = gzipSync(readFileSync('dist-file/measure/m.js')).toString('base64');
const imgs = photos.map((p) => `<img data-name="${basename(p)}" width="200" src="data:image/jpeg;base64,${readFileSync(p).toString('base64')}">`).join('\n');
const boot = `(async()=>{const b=Uint8Array.from(atob("${packed}"),c=>c.charCodeAt(0));const t=await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).text();const e=document.createElement("script");e.textContent=t;document.body.append(e)})()`;
writeFileSync('dist-file/measure.html', `<!doctype html><html><head><meta charset="utf-8"><base href="http://hololab.invalid/"><title>measure</title></head><body style="background:#111">${imgs}<script>${boot}</script></body></html>`);
console.log('[measure] dist-file/measure.html', photos.length, 'photos');
