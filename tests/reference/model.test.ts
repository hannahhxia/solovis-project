/**
 * Hand-computed expectations over fixtures/hand.manifest.json (D1, D2, D4, D5,
 * D13, D14, O17). Every expected body and result is written out by hand.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { readSeedManifest } from './manifest.ts';
import { ReferenceModel } from './model.ts';
import type { Edit } from './model.ts';

const manifest = readSeedManifest(new URL('./fixtures/hand.manifest.json', import.meta.url));

let model: ReferenceModel;
beforeEach(() => {
  model = new ReferenceModel(manifest, ['alice', 'bob']);
});

const body = (accountId: string, capabilityKey: string) => {
  const result = model.evaluate(accountId, capabilityKey);
  if (!result.ok) throw new Error(result.code);
  return result.body;
};

/** A plan grant put on `pro portfolios.max`. */
const planLimit = (value: number, expectedRevision: number | null): Edit => ({
  action: 'put',
  subjectKind: 'plan',
  subjectId: 'pro',
  capabilityKey: 'portfolios.max',
  value,
  expectedRevision,
});

const account = { subjectKind: 'account' as const, subjectId: 'acct_000001' };

const override = (value: number, expectedRevision: number | null): Edit => ({
  ...account,
  action: 'put',
  effect: 'grant',
  capabilityKey: 'portfolios.max',
  value,
  expectedRevision,
});

const remove = (expectedRevision: number): Edit => ({
  ...account,
  action: 'remove',
  capabilityKey: 'portfolios.max',
  expectedRevision,
});

describe('evaluation', () => {
  it.each([
    [
      'plan boolean grant',
      'acct_000001',
      'sso',
      'boolean',
      true,
      true,
      { source: 'plan', plan: { id: 'pro', grant: { value: true } }, override: null },
    ],
    [
      'plan enum grant',
      'acct_000001',
      'support.tier',
      'enum',
      true,
      'silver',
      { source: 'plan', plan: { id: 'pro', grant: { value: 'silver' } }, override: null },
    ],
    [
      'zero is a valid allowed grant',
      'acct_000003',
      'portfolios.max',
      'integer',
      true,
      0,
      { source: 'plan', plan: { id: 'free', grant: { value: 0 } }, override: null },
    ],
    [
      'override replaces the plan value',
      'acct_000002',
      'portfolios.max',
      'integer',
      true,
      100,
      {
        source: 'override',
        plan: { id: 'pro', grant: { value: 50 } },
        override: { effect: 'grant', value: 100 },
      },
    ],
    [
      'revoke beats the plan grant',
      'acct_000002',
      'sso',
      'boolean',
      false,
      null,
      {
        source: 'override',
        plan: { id: 'pro', grant: { value: true } },
        override: { effect: 'revoke' },
      },
    ],
    [
      'revoke of an ungranted capability',
      'acct_000003',
      'sso',
      'boolean',
      false,
      null,
      { source: 'override', plan: { id: 'free', grant: null }, override: { effect: 'revoke' } },
    ],
    [
      'override grants what the plan lacks',
      'acct_000003',
      'support.tier',
      'enum',
      true,
      'gold',
      {
        source: 'override',
        plan: { id: 'free', grant: null },
        override: { effect: 'grant', value: 'gold' },
      },
    ],
    [
      'redundant override is still the source',
      'acct_000004',
      'portfolios.max',
      'integer',
      true,
      50,
      {
        source: 'override',
        plan: { id: 'pro', grant: { value: 50 } },
        override: { effect: 'grant', value: 50 },
      },
    ],
  ])('%s', (_label, accountId, capability, type, allowed, value, explanation) => {
    expect(body(accountId, capability)).toStrictEqual({
      accountId,
      capability,
      type,
      allowed,
      value,
      explanation,
      policyRevision: 0,
    });
  });

  it('denies by default', () => {
    model.apply(
      {
        action: 'remove',
        subjectKind: 'account',
        subjectId: 'acct_000003',
        capabilityKey: 'support.tier',
        expectedRevision: 0,
      },
      1,
    );
    expect(body('acct_000003', 'support.tier')).toStrictEqual({
      accountId: 'acct_000003',
      capability: 'support.tier',
      type: 'enum',
      allowed: false,
      value: null,
      explanation: { source: 'default', plan: { id: 'free', grant: null }, override: null },
      policyRevision: 1,
    });
  });

  it('reports unknown entities as errors, capability first', () => {
    expect(model.evaluate('acct_999999', 'none')).toEqual({
      ok: false,
      status: 404,
      code: 'capability_not_found',
    });
    expect(model.evaluate('acct_999999', 'sso')).toEqual({
      ok: false,
      status: 404,
      code: 'account_not_found',
    });
    expect(model.evaluate('ACCT_000001', 'sso')).toMatchObject({ code: 'validation_failed' });
    expect(model.evaluate('acct_000001', 'Bad Key')).toMatchObject({ code: 'validation_failed' });
  });
});

describe('edits', () => {
  it('creates, updates and removes, tracking tokens, revision and history', () => {
    expect(model.apply({ ...override(7, null), actor: 'alice', reason: '  trial  ' }, 3)).toEqual({
      ok: true,
      status: 201,
      changed: true,
      entry: { capabilityKey: 'portfolios.max', effect: 'grant', value: 7, revision: 3 },
      policyRevision: 3,
      history: {
        id: 3,
        actor: 'alice',
        subjectKind: 'account',
        subjectId: 'acct_000001',
        capabilityKey: 'portfolios.max',
        operation: 'create',
        before: null,
        after: { effect: 'grant', value: 7 },
        reason: 'trial',
      },
    });
    // Gaps in history IDs are legal; the token is the ID actually committed.
    expect(model.apply(override(0, 3), 9)).toMatchObject({
      status: 200,
      entry: { value: 0, revision: 9 },
      history: {
        id: 9,
        actor: null,
        operation: 'update',
        before: { effect: 'grant', value: 7 },
        after: { effect: 'grant', value: 0 },
        reason: null,
      },
    });
    expect(body('acct_000001', 'portfolios.max')).toMatchObject({ allowed: true, value: 0 });
    expect(model.apply(remove(9), 10)).toMatchObject({
      status: 200,
      changed: true,
      entry: null,
      policyRevision: 10,
      history: { operation: 'delete', before: { effect: 'grant', value: 0 }, after: null },
    });
    expect(body('acct_000001', 'portfolios.max')).toMatchObject({
      value: 50,
      explanation: { source: 'plan', override: null },
      policyRevision: 10,
    });
  });

  it('accepts token 0 on a seeded entry and leaves other entries at 0', () => {
    expect(model.apply(planLimit(60, 0), 1)).toMatchObject({ entry: { revision: 1 } });
    expect(model.entry('plan', 'pro', 'sso')).toMatchObject({ revision: 0 });
  });

  it('writes nothing for a no-op and reports the current global revision', () => {
    model.apply(override(7, null), 4);
    expect(model.apply({ ...planLimit(50, 0), reason: 'reason only' }, 5)).toEqual({
      ok: true,
      status: 200,
      changed: false,
      entry: { capabilityKey: 'portfolios.max', value: 50, revision: 0 },
      policyRevision: 4,
      history: null,
    });
    expect(model.policyRevision).toBe(4);
  });

  it('treats a repeated revoke as a no-op and grant to revoke as an update', () => {
    const revoke: Edit = {
      action: 'put',
      subjectKind: 'account',
      subjectId: 'acct_000002',
      capabilityKey: 'sso',
      effect: 'revoke',
      expectedRevision: 0,
    };
    expect(model.apply(revoke, 1)).toMatchObject({ changed: false });
    expect(model.apply({ ...revoke, capabilityKey: 'portfolios.max' }, 1)).toMatchObject({
      changed: true,
      entry: { capabilityKey: 'portfolios.max', effect: 'revoke', revision: 1 },
      history: { before: { effect: 'grant', value: 100 }, after: { effect: 'revoke' } },
    });
  });

  it('counts creating and removing a redundant override as real changes', () => {
    expect(model.apply(override(50, null), 1)).toMatchObject({ changed: true });
    expect(model.apply(remove(1), 2)).toMatchObject({ changed: true, policyRevision: 2 });
  });

  it('isolates an override and keeps a redundant one across plan changes', () => {
    const control = body('acct_000002', 'portfolios.max');
    model.apply(override(7, null), 1);
    model.apply(planLimit(80, 0), 2);
    expect(body('acct_000001', 'portfolios.max')).toMatchObject({ value: 7 });
    expect(body('acct_000004', 'portfolios.max')).toMatchObject({
      value: 50,
      explanation: { source: 'override', plan: { grant: { value: 80 } } },
    });
    expect(body('acct_000002', 'portfolios.max')).toMatchObject({ value: control.value });
    expect(body('acct_000001', 'sso')).toMatchObject({ allowed: true });
    expect(body('acct_000003', 'portfolios.max')).toMatchObject({ value: 0 });
  });

  it('switches between unordered enum options in either direction', () => {
    const tier = (value: string, expectedRevision: number): Edit => ({
      action: 'put',
      subjectKind: 'plan',
      subjectId: 'pro',
      capabilityKey: 'support.tier',
      value,
      expectedRevision,
    });
    expect(model.apply(tier('gold', 0), 1)).toMatchObject({ changed: true });
    expect(model.apply(tier('bronze', 1), 2)).toMatchObject({ changed: true });
    expect(body('acct_000001', 'support.tier')).toMatchObject({ value: 'bronze' });
  });

  it('conflicts on a second conditional create', () => {
    expect(model.apply(override(7, null), 1)).toMatchObject({ ok: true });
    expect(model.apply(override(7, null), 2)).toEqual({
      ok: false,
      status: 409,
      code: 'already_exists',
      currentEntry: { capabilityKey: 'portfolios.max', effect: 'grant', value: 7, revision: 1 },
    });
  });

  it('conflicts on stale updates, stale no-ops and stale removes', () => {
    model.apply(planLimit(60, 0), 1);
    for (const edit of [planLimit(70, 0), planLimit(60, 0)]) {
      expect(model.apply(edit, 2)).toEqual({
        ok: false,
        status: 409,
        code: 'revision_conflict',
        currentEntry: { capabilityKey: 'portfolios.max', value: 60, revision: 1 },
      });
    }
    expect(model.apply(override(7, 1), 2)).toMatchObject({
      code: 'revision_conflict',
      currentEntry: null,
    });
    expect(model.policyRevision).toBe(1);
  });

  it('rejects a repeated remove and an old token after delete and recreate', () => {
    model.apply(override(7, null), 1);
    model.apply(remove(1), 2);
    expect(model.apply(remove(1), 3)).toMatchObject({
      code: 'revision_conflict',
      currentEntry: null,
    });
    // The absent cycle is deliberately not detected: create succeeds again.
    expect(model.apply(override(7, null), 3)).toMatchObject({ status: 201 });
    expect(model.apply(override(8, 1), 4)).toMatchObject({ code: 'revision_conflict' });
    expect(model.apply(remove(1), 4)).toMatchObject({ code: 'revision_conflict' });
  });

  it.each<[string, Edit]>([
    ['negative value', override(-1, null)],
    ['fractional value', override(1.5, null)],
    ['unsafe value', override(Number.MAX_SAFE_INTEGER + 1, null)],
    ['negative token', override(1, -1)],
    ['blank reason', { ...override(1, null), reason: '   ' }],
    ['overlong reason', { ...override(1, null), reason: 'x'.repeat(501) }],
    ['NUL in reason', { ...override(1, null), reason: 'a\u0000b' }],
    ['unknown actor', { ...override(1, null), actor: 'mallory' }],
    ['unpaired surrogate in reason', { ...override(1, null), reason: 'a\uD800' }],
    ['malformed capability key', { ...override(1, null), capabilityKey: 'Bad Key' }],
    ['malformed subject ID', { ...override(1, null), subjectId: 'Bad ID' }],
    ...[true, null].map((value): [string, Edit] => {
      const revoke: Edit = {
        ...account,
        action: 'put',
        effect: 'revoke',
        capabilityKey: 'sso',
        expectedRevision: null,
      };
      return [`revoke carrying ${String(value)}`, Object.assign(revoke, { value })];
    }),
    ['wrong type for the capability', { ...override(1, null), capabilityKey: 'sso' }],
    [
      'unknown enum option',
      {
        ...account,
        action: 'put',
        effect: 'grant',
        capabilityKey: 'support.tier',
        value: 'platinum',
        expectedRevision: null,
      },
    ],
  ])('rejects %s without changing anything', (_label, edit) => {
    expect(model.apply(edit, 1)).toEqual({ ok: false, status: 400, code: 'validation_failed' });
    expect(model.policyRevision).toBe(0);
    expect(model.entry('account', 'acct_000001', edit.capabilityKey)).toBeNull();
  });

  it('accepts a null or configured actor', () => {
    expect(model.apply({ ...override(1, null), actor: null }, 1)).toMatchObject({
      history: { actor: null },
    });
    expect(model.apply({ ...override(2, 1), actor: 'bob' }, 2)).toMatchObject({
      history: { actor: 'bob' },
    });
  });

  it('orders errors: shape, subject, capability, token, then value (O17)', () => {
    const unknown = { subjectId: 'acct_999999', capabilityKey: 'none' };
    expect(model.apply({ ...override(-1, 5), ...unknown }, 1)).toMatchObject({
      code: 'validation_failed',
    });
    expect(model.apply({ ...override(1, 5), ...unknown }, 1)).toMatchObject({
      code: 'account_not_found',
    });
    expect(model.apply({ ...planLimit(1, 5), subjectId: 'none' }, 1)).toMatchObject({
      code: 'plan_not_found',
    });
    expect(model.apply({ ...override(1, 5), capabilityKey: 'none' }, 1)).toMatchObject({
      code: 'capability_not_found',
    });
    expect(model.apply({ ...override(1, 5), capabilityKey: 'sso' }, 1)).toMatchObject({
      code: 'revision_conflict',
    });
  });

  it('refuses a history ID that does not increase', () => {
    model.apply(override(7, null), 5);
    expect(() => model.apply(override(8, 5), 5)).toThrow(RangeError);
    expect(model.entry('account', 'acct_000001', 'portfolios.max')).toMatchObject({ value: 7 });
  });

  it('refuses further changes once history IDs are exhausted', () => {
    model.apply(override(7, null), Number.MAX_SAFE_INTEGER);
    expect(model.apply(override(8, Number.MAX_SAFE_INTEGER), 1)).toEqual({
      ok: false,
      status: 500,
      code: 'internal_error',
    });
  });
});
