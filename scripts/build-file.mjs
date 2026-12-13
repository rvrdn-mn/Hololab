// Builds a variant of the app that opens straight from disk (file://) with no server:
// one classic script instead of ES modules. Handy for quick visual checks of the
// keyboard/mouse path; camera, voice and the relay still need `npm run dev`.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';

const outDir = process.argv[2] ?? 'dist-file';
await build({
  logLevel: 'warn',
  build: {
    outDir,
    emptyOutDir: true,
    modulePreload: false,
    // One page only here: a single classic script cannot be shared between two pages.
    rolldownOptions: { input: 'index.html', output: { format: 'iife', codeSplitting: false } },
  },
});
const file = `${outDir}/index.html`;
let html = readFileSync(file, 'utf8')
  .replace(/<script type="module" crossorigin/g, '<script defer')
  .replace(/<link rel="stylesheet" crossorigin/g, '<link rel="stylesheet"')
  .replace(/<link rel="manifest"[^>]*>\s*/g, '');
writeFileSync(file, html);
console.log(`[build-file] open ${file} in a browser`);

// A single self-contained page (script gzipped + inlined) for sandboxed previewers.
// Flags are injected as window.__HOLOLAB_PARAMS because such pages have no query string.
const flags = process.argv[3] ?? 'input=none&autostart=1&model=engine';
const jsName = readdirSync(`${outDir}/assets`).find((f) => f.endsWith('.js'));
const packed = gzipSync(readFileSync(`${outDir}/assets/${jsName}`)).toString('base64');
const boot = `window.__HOLOLAB_PARAMS=${JSON.stringify(flags)};(async()=>{const b=Uint8Array.from(atob("${packed}"),c=>c.charCodeAt(0));const t=await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).text();const e=document.createElement("script");e.textContent=t;document.body.append(e)})()`;
writeFileSync(`${outDir}/single.html`, html.replace(/<script defer[^>]*><\/script>/, '').replace(/<link rel="(icon|apple-touch-icon)"[^>]*>\s*/g, '').replace('<title>', '<base href="http://hololab.invalid/"><title>').replace('</body>', `<script>${boot}</script></body>`));
