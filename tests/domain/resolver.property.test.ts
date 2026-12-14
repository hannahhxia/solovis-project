// M1-T03: the production resolver against the independent reference model
// (tests/reference) over generated policy. Replay a failure with the seed and
// path fast-check prints. A path belongs to one property, so name it:
// FC_SEED=… FC_PATH=… npx vitest run tests/domain/resolver -t "<test name>"
import type { BenefitValue, Capability, OverrideSnapshot } from '@solovis/shared';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resolve } from '../../apps/api/src/domain/resolver.js';
import type { SeedManifest } from '../reference/manifest.ts';
import { ReferenceModel, type Edit } from '../reference/model.ts';

const MAX = Number.MAX_SAFE_INTEGER;
const PARAMETERS = {
  seed: Number(process.env['FC_SEED'] ?? 20261213),
  numRuns: 300,
  ...(process.env['FC_PATH'] === undefined ? {} : { path: process.env['FC_PATH'] }),
};

const OPTIONS = ['gold', 'silver', 'bronze', 'iron'];
const CAPABILITIES: Capability[] = [
  { key: 'flag', type: 'boolean', enumOptions: null, description: null },
  { key: 'limit', type: 'integer', enumOptions: null, description: null },
  { key: 'tier', type: 'enum', enumOptions: OPTIONS.slice(0, 3), description: null },
];
const PLANS = ['free', 'pro'];
// More accounts than plans, so accounts always share one.
const ACCOUNTS = ['acct_000001', 'acct_000002', 'acct_000003', 'acct_000004'];

const integer = fc.oneof(fc.constantFrom(0, 1, MAX), fc.integer({ min: 0, max: 50 }));
const valueFor = (capability: Capability): fc.Arbitrary<BenefitValue> => {
  if (capability.type === 'boolean') return fc.constant(true as const);
  if (capability.type === 'integer') return integer;
  return fc.constantFrom(...capability.enumOptions);
};
const overrideFor = (capability: Capability): fc.Arbitrary<OverrideSnapshot | null> =>
  fc.oneof(
    fc.constant(null),
    fc.constant({ effect: 'revoke' as const }),
    valueFor(capability).map((value) => ({ effect: 'grant' as const, value })),
  );

interface World {
  accountPlans: Map<string, string>;
  grants: Map<string, BenefitValue>;
  overrides: Map<string, OverrideSnapshot>;
}

const key = (subject: string, capability: string) => `${subject} ${capability}`;
const pairs = <S>(subjects: string[], build: (capability: Capability) => fc.Arbitrary<S>) =>
  fc.tuple(
    ...subjects.flatMap((subject) =>
      CAPABILITIES.map((capability) =>
        build(capability).map((value) => [key(subject, capability.key), value] as const),
      ),
    ),
  );
const present = <V>(entries: (readonly [string, V | null])[]) =>
  new Map(entries.flatMap(([name, value]) => (value === null ? [] : [[name, value] as const])));

const world: fc.Arbitrary<World> = fc
  .record({
    plans: fc.tuple(...ACCOUNTS.map(() => fc.constantFrom(...PLANS))),
    grants: pairs(PLANS, (capability) => fc.option(valueFor(capability))),
    overrides: pairs(ACCOUNTS, overrideFor),
  })
  .map(({ plans, grants, overrides }) => ({
    accountPlans: new Map(ACCOUNTS.map((id, index) => [id, plans[index] ?? 'free'])),
    grants: present<BenefitValue>(grants),
    overrides: present<OverrideSnapshot>(overrides),
  }));

function manifestOf({ accountPlans, grants, overrides }: World): SeedManifest {
  const split = (name: string) => name.split(' ') as [string, string];
  return {
    format: 'solovis-seed-manifest',
    formatVersion: 1,
    identity: { generatorVersion: 'property', seed: 0, profile: 'property' },
    capabilities: CAPABILITIES,
    plans: PLANS.map((id) => ({ id, name: id })),
    accounts: [...accountPlans].map(([id, planId]) => [id, id, planId]),
    planGrants: [...grants].map(([name, value]) => [...split(name), value]),
    overrides: [...overrides].map(([name, entry]) =>
      entry.effect === 'grant'
        ? [...split(name), 'grant', entry.value]
        : [...split(name), 'revoke'],
    ),
  };
}

function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
}

/** The production decision, looking policy up in the world itself. */
function decide(state: World, accountId: string, capability: Capability) {
  const planId = state.accountPlans.get(accountId) ?? '';
  const value = state.grants.get(key(planId, capability.key));
  const override = state.overrides.get(key(accountId, capability.key));
  // Frozen copies: a resolver that writes to its input throws.
  return resolve(
    frozen({
      capability: structuredClone(capability),
      planId,
      planGrant: value === undefined ? null : { value },
      override: override === undefined ? null : { ...override },
    }),
  );
}

function everyDecision(state: World) {
  return new Map(
    ACCOUNTS.flatMap((accountId) =>
      CAPABILITIES.map((capability) => [
        key(accountId, capability.key),
        structuredClone(decide(state, accountId, capability)),
      ]),
    ),
  );
}

/** Every account and capability: the model's whole body equals production's. */
function expectAgreement(model: ReferenceModel, state: World): void {
  for (const accountId of ACCOUNTS) {
    for (const capability of CAPABILITIES) {
      expect(model.evaluate(accountId, capability.key)).toStrictEqual({
        ok: true,
        body: {
          accountId,
          capability: capability.key,
          policyRevision: model.policyRevision,
          ...decide(state, accountId, capability),
        },
      });
    }
  }
}

const command = fc.record({
  plan: fc.boolean(),
  subject: fc.nat(3),
  capability: fc.nat(2),
  action: fc.constantFrom('grant', 'revoke', 'remove'),
  number: integer,
  option: fc.constantFrom(...OPTIONS.slice(0, 3)),
});
type Command = typeof command extends fc.Arbitrary<infer C> ? C : never;

/** Applies a command to the model and, independently, to the world. */
function perform(model: ReferenceModel, state: World, step: Command, historyId: number) {
  const subjectKind = step.plan ? 'plan' : 'account';
  const names = step.plan ? PLANS : ACCOUNTS;
  const subjectId = names[step.subject % names.length] ?? '';
  const capability = CAPABILITIES[step.capability] as Capability;
  const value =
    capability.type === 'boolean'
      ? true
      : capability.type === 'integer'
        ? step.number
        : step.option;
  const current = model.entry(subjectKind, subjectId, capability.key);
  const common = { subjectId, capabilityKey: capability.key };
  let edit: Edit;
  if (step.action === 'remove') {
    if (current === null) return null;
    edit = { ...common, action: 'remove', subjectKind, expectedRevision: current.revision };
  } else if (subjectKind === 'plan') {
    if (step.action === 'revoke') return null;
    const expectedRevision = current?.revision ?? null;
    edit = { ...common, action: 'put', subjectKind, value, expectedRevision };
  } else {
    const expectedRevision = current?.revision ?? null;
    edit =
      step.action === 'revoke'
        ? { ...common, action: 'put', subjectKind, effect: 'revoke', expectedRevision }
        : { ...common, action: 'put', subjectKind, effect: 'grant', value, expectedRevision };
  }
  expect(model.apply(edit, historyId).ok).toBe(true);

  const name = key(subjectId, capability.key);
  if (subjectKind === 'plan') {
    if (step.action === 'remove') state.grants.delete(name);
    else state.grants.set(name, value);
  } else if (step.action === 'remove') state.overrides.delete(name);
  else if (step.action === 'revoke') state.overrides.set(name, { effect: 'revoke' });
  else state.overrides.set(name, { effect: 'grant', value });
  return { subjectKind, subjectId, capability: capability.key };
}

describe('resolver against the reference model', () => {
  it('agrees on every decision and explanation, before and after edits', () => {
    fc.assert(
      fc.property(world, fc.array(command, { maxLength: 8 }), (initial, commands) => {
        const state = structuredClone(initial);
        const model = new ReferenceModel(manifestOf(state), []);
        expectAgreement(model, state);
        commands.forEach((step, index) => {
          const before = everyDecision(state);
          const target = perform(model, state, step, index + 1);
          expectAgreement(model, state);
          if (target === null) return;
          // Isolation: only the edited capability changes, and only for the
          // edited account, or for accounts on the edited plan.
          for (const [name, decision] of everyDecision(state)) {
            const [accountId = '', capability = ''] = name.split(' ');
            const touched =
              capability === target.capability &&
              (target.subjectKind === 'account'
                ? accountId === target.subjectId
                : state.accountPlans.get(accountId) === target.subjectId);
            if (!touched) expect(decision).toStrictEqual(before.get(name));
          }
        });
      }),
      PARAMETERS,
    );
  });

  it('is deterministic and leaves the policy alone', () => {
    fc.assert(
      fc.property(world, (state) => {
        const copy = structuredClone(state);
        expect(everyDecision(state)).toStrictEqual(everyDecision(state));
        expect(state).toStrictEqual(copy);
      }),
      PARAMETERS,
    );
  });

  it('keeps a returned decision intact across a different resolution', () => {
    fc.assert(
      fc.property(world, (state) => {
        const first = decide(state, 'acct_000001', CAPABILITIES[0] as Capability);
        const saved = structuredClone(first);
        decide(state, 'acct_000002', CAPABILITIES[1] as Capability);
        expect(first).toStrictEqual(saved);
      }),
      PARAMETERS,
    );
  });

  it('treats enum options as unordered for the complete decision and explanation', () => {
    const options = OPTIONS.slice(0, 3);
    const capability: Capability = {
      key: 'tier',
      type: 'enum',
      enumOptions: options,
      description: null,
    };
    const reordered = fc.shuffledSubarray(options, {
      minLength: options.length,
      maxLength: options.length,
    });
    fc.assert(
      fc.property(
        reordered,
        fc.option(valueFor(capability)),
        overrideFor(capability),
        (enumOptions, value, override) => {
          const input = {
            capability,
            planId: 'pro',
            planGrant: value === null ? null : { value },
            override,
          };
          const expected = structuredClone(resolve(frozen(structuredClone(input))));
          const permuted = { ...input, capability: { ...capability, enumOptions } };
          expect(resolve(frozen(structuredClone(permuted)))).toStrictEqual(expected);
        },
      ),
      PARAMETERS,
    );
  });

  it('returns to the plan when an override goes, and a redundant override pins', () => {
    fc.assert(
      fc.property(world, fc.nat(3), fc.nat(2), integer, (state, account, index, other) => {
        const accountId = ACCOUNTS[account] ?? '';
        const capability = CAPABILITIES[index] as Capability;
        const planId = state.accountPlans.get(accountId) ?? '';
        const granted = state.grants.get(key(planId, capability.key));

        state.overrides.delete(key(accountId, capability.key));
        const inherited = decide(state, accountId, capability);
        expect(inherited.explanation.source).toBe(granted === undefined ? 'default' : 'plan');
        expect(inherited.value).toBe(granted ?? null);
        expect(inherited.allowed).toBe(granted !== undefined); // zero is allowed

        if (granted === undefined) return;
        state.overrides.set(key(accountId, capability.key), { effect: 'grant', value: granted });
        if (capability.type === 'integer') state.grants.set(key(planId, capability.key), other);
        else state.grants.delete(key(planId, capability.key));
        const pinned = decide(state, accountId, capability);
        expect(pinned).toMatchObject({ allowed: true, value: granted });
        expect(pinned.explanation.source).toBe('override');
      }),
      PARAMETERS,
    );
  });
});
