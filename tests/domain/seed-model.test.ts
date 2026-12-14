// M1-T05: the seeded database agrees with the manifest, and the independent
// model, reading only that manifest as JSON, agrees with the resolver applied to
// what the database holds.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BenefitValue, Capability, OverrideSnapshot } from '@solovis/shared';
import { describe, expect, it } from 'vitest';
import { resolve } from '../../apps/api/src/domain/resolver.js';
import { openDatabase } from '../../apps/api/src/persistence/connection.js';
import { applyMigrations } from '../../apps/api/src/persistence/migrate.js';
import { generateSeed } from '../../apps/api/src/persistence/seed/generate.js';
import { insertSeed } from '../../apps/api/src/persistence/seed/insert.js';
import { InvalidSeedError, validateSeed } from '../../apps/api/src/persistence/seed/manifest.js';
import { ManifestError, parseSeedManifest } from '../reference/manifest.ts';
import { ReferenceModel } from '../reference/model.ts';

type Row = Record<string, string | null>;

describe.each(['demo', 'acceptance'] as const)('%s seed', (profile) => {
  it('gives the same decisions from the database and from the manifest', () => {
    const { manifest, fixtures } = generateSeed(profile);
    const directory = mkdtempSync(path.join(tmpdir(), 'entitlements-model-'));
    const db = openDatabase(path.join(directory, 'seed.sqlite3'), { create: true });
    try {
      applyMigrations(db);
      insertSeed(db, manifest);
      const model = new ReferenceModel(parseSeedManifest(JSON.parse(JSON.stringify(manifest))), []);

      // A test-only reading of the tables, separate from the M1-T07 query.
      const one = (sql: string, ...args: string[]) => db.prepare<string[], Row>(sql).get(...args);
      const decide = (accountId: string, capabilityKey: string) => {
        const capability = manifest.capabilities.find((c) => c.key === capabilityKey) as Capability;
        const planId =
          one('SELECT plan_id FROM accounts WHERE id = ?', accountId)?.['plan_id'] ?? '';
        const grant = one(
          'SELECT value FROM plan_grants WHERE plan_id = ? AND capability_key = ?',
          planId,
          capabilityKey,
        );
        const override = one(
          'SELECT effect, value FROM account_overrides WHERE account_id = ? AND capability_key = ?',
          accountId,
          capabilityKey,
        );
        const parse = (text: string | null | undefined) => JSON.parse(text ?? '') as BenefitValue;
        const snapshot: OverrideSnapshot | null =
          override === undefined
            ? null
            : override['effect'] === 'revoke'
              ? { effect: 'revoke' }
              : { effect: 'grant', value: parse(override['value']) };
        return resolve({
          capability,
          planId,
          planGrant: grant === undefined ? null : { value: parse(grant['value']) },
          override: snapshot,
        });
      };
      const check = (accountId: string, capabilityKey: string) => {
        const expected = {
          accountId,
          capability: capabilityKey,
          policyRevision: 0,
          ...decide(accountId, capabilityKey),
        };
        expect(model.evaluate(accountId, capabilityKey)).toStrictEqual({
          ok: true,
          body: expected,
        });
        return expected;
      };

      // Every overridden pair (sampled when there are many) and the named cases.
      const step = Math.max(1, Math.floor(manifest.overrides.length / 500));
      for (let i = 0; i < manifest.overrides.length; i += step) {
        const [accountId, capabilityKey] = manifest.overrides[i] ?? ['', ''];
        check(accountId, capabilityKey);
      }
      for (const account of manifest.accounts.slice(0, 40)) {
        for (const capability of manifest.capabilities) check(account[0], capability.key);
      }

      const { cases, sharingAccountIds, hotCapabilityKey, overriddenAccountId, control } = fixtures;
      const of = (pair: { accountId: string; capabilityKey: string }) =>
        check(pair.accountId, pair.capabilityKey);
      expect(of(cases.planGrant)).toMatchObject({ allowed: true, explanation: { source: 'plan' } });
      expect(of(cases.overrideGrant)).toMatchObject({
        allowed: true,
        explanation: { source: 'override', plan: { grant: null } },
      });
      expect(of(cases.overrideRevoke)).toMatchObject({
        allowed: false,
        explanation: { source: 'override', plan: { grant: {} } },
      });
      expect(of(cases.defaultDeny)).toMatchObject({
        allowed: false,
        explanation: { source: 'default' },
      });
      expect(of(cases.zeroGrant)).toMatchObject({ allowed: true, value: 0 });
      expect(of(control)).toMatchObject({ allowed: true, explanation: { source: 'plan' } });
      for (const cases of Object.values(fixtures.byType)) {
        expect(of(cases.grant)).toMatchObject({
          allowed: true,
          explanation: { source: 'override' },
        });
        expect(of(cases.revoke)).toMatchObject({
          allowed: false,
          explanation: { source: 'override' },
        });
        expect(of(cases.absent)).toMatchObject({
          allowed: false,
          explanation: { source: 'default' },
        });
      }
      for (const accountId of sharingAccountIds) {
        expect(check(accountId, hotCapabilityKey)).toMatchObject({ value: 25 });
      }
      expect(check(overriddenAccountId, hotCapabilityKey)).toMatchObject({
        value: 100,
        explanation: { source: 'override', plan: { id: fixtures.hotPlanId, grant: { value: 25 } } },
      });
    } finally {
      db.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe.each(['generatorVersion', 'profile'] as const)('manifest identity %s', (field) => {
  const { manifest } = generateSeed('demo');

  it.each([
    ['blank text', ' \t'],
    ['embedded NUL', 'seed\0name'],
    ['an unpaired surrogate', 'seed\uD800'],
    ['201 code points', '😀'.repeat(201)],
  ])('rejects %s in both readers', (_, value) => {
    const candidate = { ...manifest, identity: { ...manifest.identity, [field]: value } };
    expect(() => validateSeed(candidate)).toThrow(InvalidSeedError);
    expect(() => parseSeedManifest(candidate)).toThrow(ManifestError);
  });

  it('accepts 200 astral code points in both readers', () => {
    const candidate = {
      ...manifest,
      identity: { ...manifest.identity, [field]: '😀'.repeat(200) },
    };
    expect(() => validateSeed(candidate)).not.toThrow();
    expect(parseSeedManifest(candidate).identity).toStrictEqual(candidate.identity);
  });
});
