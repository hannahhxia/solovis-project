import { defaultClientConditions, defaultServerConditions } from 'vite';
import { configDefaults, defineConfig } from 'vitest/config';

// Unit, property, integration and tooling tests. Browser workflows (Playwright)
// and the sustained benchmark have their own entry points (O28).
export default defineConfig({
  resolve: {
    // Test workspace packages from TypeScript source, never from stale dist/ output.
    conditions: ['source', ...defaultClientConditions],
  },
  ssr: {
    resolve: {
      conditions: ['source', ...defaultServerConditions],
      externalConditions: ['source'],
    },
  },
  test: {
    include: [
      'packages/*/test/**/*.test.ts',
      'apps/*/test/**/*.test.{ts,tsx}',
      'tests/**/*.test.ts',
      'benchmarks/**/*.test.ts',
    ],
    // Needs the built server: `npm run test:s3`.
    exclude: [...configDefaults.exclude, 'tests/s3/**'],
    environment: 'node',
    allowOnly: false,
    passWithNoTests: false,
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**', 'apps/*/src/**', 'scripts/lib/**'],
      reporter: ['text', 'html', 'json-summary'],
      reportsDirectory: 'coverage',
    },
  },
});
