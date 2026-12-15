/**
 * Writes a validated seed into an empty, migrated database in one transaction.
 * Seeded entries have revision 0 and there is no history (D13). Initialization
 * (M1-T06) decides when this runs.
 */
import type { Database } from 'better-sqlite3';
import { InvalidSeedError, fingerprintSeed, validateSeed, type SeedManifest } from './manifest.js';

const DOMAIN_TABLES = [
  'plans',
  'capabilities',
  'accounts',
  'plan_grants',
  'account_overrides',
  'policy_history',
];

export function insertSeed(db: Database, manifest: SeedManifest): void {
  validateSeed(manifest);
  const run = db.transaction(() => {
    for (const table of DOMAIN_TABLES) {
      if (db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get() !== undefined) {
        throw new InvalidSeedError(`Refusing to seed: ${table} is not empty`);
      }
    }
    const plan = db.prepare('INSERT INTO plans (id, name, description) VALUES (?, ?, ?)');
    for (const { id, name, description } of manifest.plans) {
      plan.run(id, name, description ?? null);
    }

    const capability = db.prepare(
      'INSERT INTO capabilities (key, type, enum_options, description) VALUES (?, ?, ?, ?)',
    );
    for (const { key, type, enumOptions, description } of manifest.capabilities) {
      const options = enumOptions === null ? null : JSON.stringify(enumOptions);
      capability.run(key, type, options, description);
    }

    const account = db.prepare('INSERT INTO accounts (id, name, plan_id) VALUES (?, ?, ?)');
    for (const row of manifest.accounts) account.run(...row);

    const planGrant = db.prepare(
      'INSERT INTO plan_grants (plan_id, capability_key, value, revision) VALUES (?, ?, ?, 0)',
    );
    for (const [planId, key, value] of manifest.planGrants) {
      planGrant.run(planId, key, JSON.stringify(value));
    }

    const override = db.prepare(
      `INSERT INTO account_overrides (account_id, capability_key, effect, value, revision)
       VALUES (?, ?, ?, ?, 0)`,
    );
    for (const entry of manifest.overrides) {
      const value = entry[2] === 'grant' ? JSON.stringify(entry[3]) : null;
      override.run(entry[0], entry[1], entry[2], value);
    }

    const { profile, generatorVersion, seed } = manifest.identity;
    db.prepare(
      `INSERT INTO seed_metadata (id, profile, generator_version, seed, fingerprint)
       VALUES (1, ?, ?, ?, ?)`,
    ).run(profile, generatorVersion, seed, fingerprintSeed(manifest));
  });
  run.immediate();
}
