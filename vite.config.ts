import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const e2e = process.env.NODE_ENV === 'test' && process.env.WTB_E2E === '1';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: 'localhost',
    port: 3000,
    strictPort: true,
    open: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: e2e ? '127.0.0.1' : 'localhost',
    proxy: e2e ? { '/api': { target: 'http://127.0.0.2:3002', changeOrigin: true } } : undefined,
    port: 4173,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
