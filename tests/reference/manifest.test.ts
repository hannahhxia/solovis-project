/** The seed manifest format that the independent reference model reads (O26). */
import { describe, expect, it } from 'vitest';
import { ManifestError, parseSeedManifest, readSeedManifest } from './manifest.ts';
import type { SeedManifest } from './manifest.ts';
import { ReferenceModel } from './model.ts';

const hand = (): SeedManifest =>
  readSeedManifest(new URL('./fixtures/hand.manifest.json', import.meta.url));

/** The hand fixture with one top-level property replaced. */
const withProperty = (key: string, value: unknown): unknown => ({ ...hand(), [key]: value });

const boolean = { key: 'sso', type: 'boolean', enumOptions: null, description: null };
const enumeration = { ...boolean, key: 'tier', type: 'enum' };

describe('seed manifest', () => {
  it('reads the hand-authored fixture and survives a JSON round trip', () => {
    const manifest = hand();
    expect(manifest.identity).toEqual({ generatorVersion: 'hand-1', seed: 0, profile: 'hand' });
    expect(parseSeedManifest(JSON.parse(JSON.stringify(manifest)))).toEqual(manifest);
  });

  it.each<[string, string, unknown]>([
    ['unknown property', 'extra', 1],
    ['wrong format version', 'formatVersion', 2],
    ['blank plan description', 'plans', [{ id: 'pro', name: 'Pro', description: ' ' }]],
    ['incomplete identity', 'identity', { seed: 1, profile: 'demo' }],
    ['fractional seed', 'identity', { generatorVersion: '1', seed: 1.5, profile: 'demo' }],
    ['duplicate capability', 'capabilities', [boolean, boolean]],
    ['options on a boolean', 'capabilities', [{ ...boolean, enumOptions: ['a'] }]],
    ['empty enum', 'capabilities', [{ ...enumeration, enumOptions: [] }]],
    ['repeated option', 'capabilities', [{ ...enumeration, enumOptions: ['a', 'a'] }]],
    [
      'duplicate plan name',
      'plans',
      [
        { id: 'a', name: 'A' },
        { id: 'b', name: 'A' },
      ],
    ],
    ['unknown account plan', 'accounts', [['acct_000001', 'A', 'none']]],
    ['bad identifier', 'accounts', [['Acct 1', 'A', 'pro']]],
    ['blank name', 'accounts', [['acct_000001', '  ', 'pro']]],
    ['unknown grant capability', 'planGrants', [['pro', 'none', true]]],
    ['false grant', 'planGrants', [['pro', 'sso', false]]],
    ['boolean given a number', 'planGrants', [['pro', 'sso', 1]]],
    ['negative integer', 'planGrants', [['pro', 'portfolios.max', -1]]],
    ['fraction', 'planGrants', [['pro', 'portfolios.max', 1.5]]],
    ['unsafe integer', 'planGrants', [['pro', 'portfolios.max', Number.MAX_SAFE_INTEGER + 1]]],
    ['numeric string', 'planGrants', [['pro', 'portfolios.max', '5']]],
    ['option in the wrong case', 'planGrants', [['pro', 'support.tier', 'Gold']]],
    [
      'duplicate grant',
      'planGrants',
      [
        ['pro', 'sso', true],
        ['pro', 'sso', true],
      ],
    ],
    ['revoke with a value', 'overrides', [['acct_000001', 'sso', 'revoke', null]]],
    ['grant without a value', 'overrides', [['acct_000001', 'sso', 'grant']]],
    ['unknown effect', 'overrides', [['acct_000001', 'sso', 'deny']]],
    ['unknown override account', 'overrides', [['acct_999999', 'sso', 'revoke']]],
    [
      'duplicate override',
      'overrides',
      [
        ['acct_000001', 'sso', 'revoke'],
        ['acct_000001', 'sso', 'grant', true],
      ],
    ],
    ['surrogate in an account name', 'accounts', [['acct_000001', 'A\uD800', 'pro']]],
    ['surrogate in a plan name', 'plans', [{ id: 'a', name: '\uDC00' }]],
    ['surrogate in a description', 'capabilities', [{ ...boolean, description: '\uD800' }]],
    ['surrogate in an option', 'capabilities', [{ ...enumeration, enumOptions: ['\uD800'] }]],
    ['surrogate in the profile', 'identity', { generatorVersion: '1', seed: 1, profile: '\uD800' }],
  ])('rejects %s', (_label, key, value) => {
    const parse = () => parseSeedManifest(withProperty(key, value));
    expect(parse).toThrow(ManifestError);
    // The error must come from the replaced property, not from a reference it broke.
    expect(parse).toThrow(key === 'extra' ? 'exactly the properties' : `/${key}`);
  });

  it('accepts zero and the largest safe integer', () => {
    const planGrants = [
      ['free', 'portfolios.max', 0],
      ['pro', 'portfolios.max', Number.MAX_SAFE_INTEGER],
    ];
    expect(parseSeedManifest(withProperty('planGrants', planGrants)).planGrants).toEqual(
      planGrants,
    );
  });

  it('loads an acceptance-sized manifest (D7)', () => {
    const range = (length: number) => Array.from({ length }, (_, index) => index);
    const plan = (index: number) => `plan-${String(index % 5)}`;
    const capability = (index: number) => `cap-${String(index % 50)}`;
    const account = (index: number) => `acct_${String(index + 1).padStart(6, '0')}`;
    const manifest = parseSeedManifest({
      format: 'solovis-seed-manifest',
      formatVersion: 1,
      identity: { generatorVersion: 'synthetic', seed: 1, profile: 'acceptance' },
      capabilities: range(50).map((i) => ({ ...boolean, key: capability(i) })),
      plans: range(5).map((i) => ({ id: plan(i), name: plan(i) })),
      accounts: range(100_000).map((i) => [account(i), `Account ${String(i)}`, plan(i)]),
      planGrants: range(125).map((i) => [plan(i), capability(Math.floor(i / 5)), true]),
      overrides: range(20_000).map((i) => [account(i * 5), capability(i), 'revoke']),
    });
    const model = new ReferenceModel(manifest, []);
    expect(model.evaluate('acct_000001', 'cap-0')).toMatchObject({
      ok: true,
      body: { allowed: false, explanation: { source: 'override' } },
    });
    expect(model.evaluate('acct_100000', 'cap-0')).toMatchObject({
      ok: true,
      body: { allowed: true, explanation: { source: 'plan' } },
    });
  });
});
