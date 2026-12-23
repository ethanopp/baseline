import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `bun run dev` runs the API on API_PORT and this dev server in front of it.
const api = `http://localhost:${process.env.API_PORT ?? 3001}`;

export default defineConfig({
  root: 'src/web',
  plugins: [react()],
  build: { outDir: '../../dist', emptyOutDir: true },
  server: { proxy: { '/api': api, '/health': api } },
});
