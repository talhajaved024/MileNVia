import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Single browser origin: the dev server proxies /api to the local Fastify service (docs/backend/api-handoff.md).
// The API's CSRF/Origin check expects http://localhost:5173, so the port is strict.
const apiTarget = process.env.PM_API_TARGET ?? 'http://127.0.0.1:3001';
const proxy = { '/api': { target: apiTarget, changeOrigin: false } };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: { host: 'localhost', port: 5173, strictPort: true, proxy },
  preview: { host: 'localhost', port: 4173, strictPort: true, proxy },
  build: { target: 'es2023', sourcemap: 'hidden', reportCompressedSize: true },
});
