/** Compare the actual starting database to the independent manifest before timing. */
import Database from 'better-sqlite3';
import { isDeepStrictEqual } from 'node:util';
import type { SeedManifest } from '../../tests/reference/manifest.ts';

export function checkSeedBaseline(file: string, manifest: SeedManifest): void {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const check = (table: string, sql: string, expected: readonly unknown[][]): void => {
      const order = (rows: readonly unknown[]) => rows.map((row) => JSON.stringify(row)).sort();
      if (!isDeepStrictEqual(order(db.prepare(sql).raw().all()), order(expected))) {
        throw new Error(`seed baseline differs from manifest: ${table}`);
      }
    };
    db.transaction(() => {
      check(
        'capabilities',
        'SELECT key, type, enum_options, description FROM capabilities',
        manifest.capabilities.map(({ key, type, enumOptions, description }) => [
          key,
          type,
          enumOptions === null ? null : JSON.stringify(enumOptions),
          description,
        ]),
      );
      check(
        'plans',
        'SELECT id, name FROM plans',
        manifest.plans.map(({ id, name }) => [id, name]),
      );
      check('accounts', 'SELECT id, name, plan_id FROM accounts', manifest.accounts);
      check(
        'plan_grants',
        'SELECT plan_id, capability_key, value, revision FROM plan_grants',
        manifest.planGrants.map(([plan, key, value]) => [plan, key, JSON.stringify(value), 0]),
      );
      check(
        'account_overrides',
        'SELECT account_id, capability_key, effect, value, revision FROM account_overrides',
        manifest.overrides.map(([account, key, effect, value]) => [
          account,
          key,
          effect,
          effect === 'revoke' ? null : JSON.stringify(value),
          0,
        ]),
      );
      check('policy_history', 'SELECT id FROM policy_history', []);
    })();
  } finally {
    db.close();
  }
}
