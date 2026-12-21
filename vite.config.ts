import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Copies runtime assets from node_modules into web/public so the app serves them itself
 * (no CDN): the face-detection model, and pdf.js's image decoders and standard fonts,
 * which scanned PDFs (JBIG2 / JPEG 2000) and PDFs without embedded fonts need.
 */
function vendorAssets(): Plugin {
  const copies: [string, string, (f: string) => boolean][] = [
    ['node_modules/@vladmandic/human/models', 'web/public/models', (f) => f === 'blazeface.json' || f === 'blazeface.bin'],
    ['node_modules/pdfjs-dist/wasm', 'web/public/pdfjs/wasm', (f) => !f.startsWith('quickjs')],
    ['node_modules/pdfjs-dist/standard_fonts', 'web/public/pdfjs/standard_fonts', () => true],
  ];
  return {
    name: 'copy-vendor-assets',
    buildStart() {
      for (const [from, to, keep] of copies) {
        const src = resolve(import.meta.dirname, from);
        const dest = resolve(import.meta.dirname, to);
        mkdirSync(dest, { recursive: true });
        for (const f of readdirSync(src)) {
          if (keep(f) && !existsSync(join(dest, f))) copyFileSync(join(src, f), join(dest, f));
        }
      }
    },
  };
}

export default defineConfig({
  root: 'web',
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    chunkSizeWarningLimit: 4000,
  },
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3000' },
  },
  plugins: [
    vendorAssets(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Family Archive',
        short_name: 'Family',
        description: 'Our family tree, photos and documents',
        theme_color: '#1f4d3f',
        background_color: '#f7f5f0',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Cache only the app itself. Family data and files are never stored by the service worker.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        globIgnores: ['**/human*.js', '**/pdf.worker*.js', '**/PdfViewer-*.js', 'models/**', 'pdfjs/**', '**/*-{cyrillic,cyrillic-ext,greek,greek-ext,vietnamese}-*.woff2'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [],
      },
    }),
  ],
});
