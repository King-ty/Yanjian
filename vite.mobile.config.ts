import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// Packaged mobile build: all external network calls go through the native bridge,
// so WebView CSP connect-src is restricted to 'self' (the virtual package origin).
export const MOBILE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; font-src 'self' data:; connect-src 'self'; " +
  "base-uri 'none'; form-action 'none'; object-src 'none'";

export default defineConfig({
  root: 'mobile',
  base: './',
  publicDir: false,
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('.', import.meta.url)) },
  },
  define: {
    __YANJIAN_QA_REPO__: JSON.stringify(process.env.YANJIAN_QA_REPO || ''),
    __YANJIAN_QA_REPO_ID__: JSON.stringify(process.env.YANJIAN_QA_REPO_ID || ''),
    __YANJIAN_QA_BRANCH__: JSON.stringify(
      process.env.YANJIAN_QA_REPO ? process.env.YANJIAN_QA_BRANCH || 'main' : '',
    ),
  },
  build: {
    outDir: '../dist-mobile',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    modulePreload: { polyfill: false },
  },
});
