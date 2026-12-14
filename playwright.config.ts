/**
 * Browser tests (O28): the built UI and API together, in Chromium, against a
 * throwaway database. Run with `npm run test:browser`, which builds first.
 */
import { defineConfig, devices } from '@playwright/test';

const PORT = 3210;
const baseURL = `http://127.0.0.1:${String(PORT)}`;

export default defineConfig({
  testDir: 'tests/browser',
  testMatch: '*.spec.ts',
  forbidOnly: true,
  retries: 0,
  // One server and one database: tests that edit must not overlap.
  workers: 1,
  reporter: 'list',
  // Kept only for a failure, under the ignored `test-results/`.
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node tests/browser/serve.ts',
    url: `${baseURL}/health/ready`,
    env: { ENTITLEMENTS_PORT: String(PORT) },
    reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
  },
});
