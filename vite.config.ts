import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { attachRelay } from './relay/server.ts';
import { stripPrivateModels } from './scripts/publicLibrary.ts';

// HTTPS for the phone (Phase 3): `mkcert` certificates in ./certs switch it on. See SETUP-PHONE.md.
const key = 'certs/key.pem';
const cert = 'certs/cert.pem';
const https = existsSync(key) && existsSync(cert) ? { key: readFileSync(key), cert: readFileSync(cert) } : undefined;

/** Runs the hand-frame relay on the dev server itself (same port and certificate, path /relay). */
const relay = (): Plugin => ({
  name: 'hololab-relay',
  configureServer(server) {
    if (server.httpServer) attachRelay(server.httpServer);
  },
  configurePreviewServer(server) {
    attachRelay(server.httpServer);
  },
});

// A build that is going on the public web (GitHub Pages, or `npm run build:public`) leaves out
// every library model not marked as free to share. A normal local build keeps them all.
const isPublic = process.env.HOLOLAB_PUBLIC === '1' || process.env.GITHUB_ACTIONS === 'true';
const publicLibrary = (): Plugin => {
  let outDir = 'dist';
  return {
    name: 'hololab-public-library',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      if (!isPublic) return;
      const { kept, removed } = stripPrivateModels(resolve(outDir, 'library'));
      console.log(`[hololab] public build: ${kept.length} library models published, ${removed.length} private left out`);
    },
  };
};

// The public site may only load files from itself: no scripts, models, fonts or connections from
// any other address, so nothing a visitor does (camera, hands, imported files) can leave the page.
// Static hosting cannot send headers, so the rules go into each page as a <meta> tag.
// 'wasm-unsafe-eval' lets the hand tracker and the Studio's file readers run their WebAssembly;
// inline styles are allowed because the interface sets a few style attributes.
// The Studio's STEP reader (occt-import-js) builds small functions at run time, so the Studio
// page also needs 'unsafe-eval'. The Studio never opens the camera; the lab page does not get it.
const contentSecurityPolicy = (studio: boolean): string => [
  "default-src 'self'",
  `script-src 'self' 'wasm-unsafe-eval'${studio ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' data: blob: mediastream:",
  "connect-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');
const securityHeaders = (): Plugin => ({
  name: 'hololab-security-meta',
  apply: 'build',
  transformIndexHtml: {
    order: 'pre',
    handler(html, ctx) {
      if (!isPublic) return html;
      const csp = contentSecurityPolicy(/studio\.html$/.test(ctx.filename));
      return html.replace(
        /<meta charset="utf-8" \/>/,
        `<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />\n    <meta name="referrer" content="no-referrer" />`,
      );
    },
  },
});

// Two pages: the lab itself (index.html) and the Studio that prepares models (studio.html).
const version = JSON.parse(readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8')).version as string;

export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(`v${version}`) },
  plugins: [relay(), publicLibrary(), securityHeaders()],
  server: { https, port: 5173, strictPort: false },
  preview: { https, port: 4173 },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    rolldownOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        studio: resolve(import.meta.dirname, 'studio.html'),
      },
    },
  },
});
