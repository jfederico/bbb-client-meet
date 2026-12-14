import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Served by bbb-client-adapter at /meet/ (ADAPTER_STATIC), so every API and GraphQL call is
// same-origin with the adapter, as the contract's join flow expects.
export default defineConfig({
  base: '/meet/',
  plugins: [react()],
  build: { outDir: 'dist', sourcemap: true },
});
