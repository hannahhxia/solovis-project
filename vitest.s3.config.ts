import { defaultClientConditions, defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

// The optional two-instance demonstration (M7-T01, O27). It runs the built
// server, so it is not part of `npm test`: use `npm run test:s3`.
export default defineConfig({
  resolve: { conditions: ['source', ...defaultClientConditions] },
  ssr: {
    resolve: {
      conditions: ['source', ...defaultServerConditions],
      externalConditions: ['source'],
    },
  },
  test: {
    include: ['tests/s3/**/*.test.ts'],
    environment: 'node',
    allowOnly: false,
    passWithNoTests: false,
    testTimeout: 60_000,
  },
});
