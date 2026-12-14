import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';

/** The same variables the API reads, so that one setting moves both sides. */
function port(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  if (!/^[1-9][0-9]{0,4}$/.test(raw) || Number(raw) > 65535) {
    throw new Error(`${name} must be an integer from 1 to 65535`);
  }
  return Number(raw);
}

export default defineConfig(() => ({
  plugins: [react(), tailwindcss()],
  resolve: {
    // Resolve @solovis/shared from TypeScript source rather than its build output.
    conditions: ['source', ...defaultClientConditions],
  },
  // Loopback only (D17). The API must be started with ENTITLEMENTS_DEV_UI_PORT
  // set to this port. Vite's own allowed-host check stays on: behind the proxy
  // it is what stops DNS rebinding.
  server: {
    host: '127.0.0.1',
    port: port('ENTITLEMENTS_DEV_UI_PORT', 5173),
    strictPort: true,
    proxy: {
      // An IPv4 address, not `localhost`; `changeOrigin` sends the API its own Host.
      '/v1': {
        target: `http://127.0.0.1:${String(port('ENTITLEMENTS_PORT', 3000))}`,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // The content security policy does not allow `data:` URLs.
    assetsInlineLimit: 0,
  },
}));
