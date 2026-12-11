import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// Single browser origin: the dev server proxies /api to the local Fastify service (docs/backend/api-handoff.md).
// The API's CSRF/Origin check expects http://localhost:5173, so the port is strict.
const apiTarget = process.env.PM_API_TARGET ?? 'http://127.0.0.1:3001';
const proxy = { '/api': { target: apiTarget, changeOrigin: false } };

// Each build gets its own id: it is compiled into the app and written to /version.json, which open tabs poll to show
// the "app was updated" banner after a deployment (src/app/app-update.ts). Caddy serves it with no-cache.
const buildId = process.env.PM_BUILD_ID ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
function versionFile(): Plugin {
  return {
    name: 'pm-version-file',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: `${JSON.stringify({ build: buildId })}\n` });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), versionFile()],
  define: { __APP_BUILD__: JSON.stringify(buildId) },
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: { host: 'localhost', port: 5173, strictPort: true, proxy },
  preview: { host: 'localhost', port: 4173, strictPort: true, proxy },
  build: { target: 'es2023', sourcemap: 'hidden', reportCompressedSize: true },
});
