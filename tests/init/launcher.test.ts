// M2-T05: the reusable launcher starts, serves, stops and cleans up.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { launch } from '../support/launcher.ts';

describe('launcher', () => {
  it('runs a server on a disposable database and removes it', async () => {
    const server = await launch({ fromSource: true });
    try {
      const response = await fetch(
        `${server.baseUrl}/v1/accounts/acct_000001/entitlements/portfolios.max`,
      );
      expect(response.status).toBe(200);
      expect(JSON.parse(readFileSync(server.manifestPath, 'utf8'))).toHaveProperty('accounts');
      expect(await server.stop()).toBe(0);
      expect(existsSync(server.databasePath)).toBe(true);
    } finally {
      await server.dispose();
    }
    expect(existsSync(server.databasePath)).toBe(false);
  }, 60_000);
});
