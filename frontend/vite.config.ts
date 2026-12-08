import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// Shown on the login / lock screens so you can tell which build is installed: CI run number + commit, else the local build time.
const sha = (process.env.GITHUB_SHA || '').slice(0, 7);
const BUILD = process.env.GITHUB_RUN_NUMBER ? `#${process.env.GITHUB_RUN_NUMBER} · ${sha}` : `dev · ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;

export default defineConfig({
  define: { __APP_BUILD__: JSON.stringify(BUILD) },
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@imenu25/shared': path.resolve(__dirname, '../shared/types/index.ts'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      '/uploads': { target: 'http://localhost:3001', changeOrigin: true },
    },
  },
});
