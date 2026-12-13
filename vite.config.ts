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

// Two pages: the lab itself (index.html) and the Studio that prepares models (studio.html).
const version = JSON.parse(readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8')).version as string;

export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(`v${version}`) },
  plugins: [relay(), publicLibrary()],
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
