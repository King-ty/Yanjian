import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// Static build for GitHub Pages. Set YANJIAN_WEB_BASE=/Yanjian/ in CI for project pages.
const rawBase = process.env.YANJIAN_WEB_BASE || './';
const base = rawBase === './' || rawBase.endsWith('/') ? rawBase : rawBase + '/';

const gatewayOrigins = (() => {
  const origins = new Set(['https://research-desk.yanjian-lab.workers.dev']);
  const envUrl = process.env.VITE_GATEWAY_URL;
  if (envUrl) {
    try {
      origins.add(new URL(envUrl).origin);
    } catch {
      // Ignore invalid optional env override.
    }
  }
  return [...origins].join(' ');
})();

export const PROD_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; font-src 'self'; " +
  `connect-src 'self' https://api.github.com https://api.zotero.org ${gatewayOrigins}; ` +
  "worker-src 'self'; manifest-src 'self'; base-uri 'self'; form-action 'self' https://github.com";

function prodCspPlugin(): Plugin {
  return {
    name: 'yanjian-prod-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        return html.replace(
          '<head>',
          `<head>\n    <meta http-equiv="Content-Security-Policy" content="${PROD_CSP}">`,
        );
      },
    },
  };
}

export default defineConfig({
  root: 'web',
  base,
  publicDir: fileURLToPath(new URL('./web/public', import.meta.url)),
  plugins: [react(), tailwindcss(), prodCspPlugin()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('.', import.meta.url)) },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  build: {
    outDir: '../dist-web',
    emptyOutDir: true,
    target: 'es2022',
    rolldownOptions: {
      input: {
        main: fileURLToPath(new URL('./web/index.html', import.meta.url)),
        callback: fileURLToPath(
          new URL('./web/auth/callback/index.html', import.meta.url),
        ),
      },
    },
  },
});
