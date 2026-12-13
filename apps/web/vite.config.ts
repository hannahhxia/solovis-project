import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';

// Minimal build configuration for M0. M4-T01 owns the dev server, loopback
// binding, API proxy and same-origin delivery settings.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // Resolve @solovis/shared from TypeScript source rather than its build output.
    conditions: ['source', ...defaultClientConditions],
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
