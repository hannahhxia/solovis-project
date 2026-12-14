// M2-T02: random edit sequences through the production service against the
// independent reference model, then I4 and every affected decision.
// Replay a failure with FC_SEED and FC_PATH.
import type { BenefitValue } from '@solovis/shared';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resolve } from '../../apps/api/src/domain/resolver.js';
import { createEvaluationRepository } from '../../apps/api/src/persistence/evaluation.js';
import { createManagementService } from '../../apps/api/src/services/management.js';
import { parseSeedManifest } from '../reference/manifest.ts';
import { ReferenceModel, type Edit as ModelEdit } from '../reference/model.ts';
import { brokenInvariants, demoDatabase } from '../support/policy-db.ts';

const ACTORS = ['demo-admin-1'];
// Unknown entities, bad values, actors and reasons are kept rare, so that most
// commands reach the token and write rules.
const PLANS = ['free', 'pro', 'free', 'pro', 'free', 'pro', 'ghost'];
const ACCOUNTS = ['acct_000001', 'acct_000003', 'acct_000006'];
const KEYS = ['portfolios.max', 'users.max', 'reports.export', 'support.tier'];
const FITTING: Record<string, BenefitValue[]> = {
  'portfolios.max': [0, 25, Number.MAX_SAFE_INTEGER],
  'users.max': [0, 25, Number.MAX_SAFE_INTEGER],
  'reports.export': [true],
  'support.tier': ['community', 'priority'],
};
const rarely = <T>(usual: fc.Arbitrary<T>, rare: fc.Arbitrary<T>) =>
  fc.oneof({ weight: 12, arbitrary: usual }, { weight: 1, arbitrary: rare });

const command = fc.record({
  plan: fc.boolean(),
  subject: rarely(fc.nat(5), fc.constant(6)),
  key: rarely(fc.constantFrom(...KEYS), fc.constant('nope')),
  action: fc.constantFrom('grant', 'grant', 'grant', 'revoke', 'remove'),
  value: fc.nat(2),
  unfit: rarely(fc.constant(null), fc.constantFrom<BenefitValue>(true, 1, 'no')),
  // How the caller's token relates to the truth; most should be right.
  token: fc.constantFrom('right', 'right', 'right', 'right', 'stale', 'create'),
  actor: rarely(fc.constantFrom(null, 'demo-admin-1'), fc.constant('intruder')),
  reason: rarely(fc.constantFrom(null, ' why '), fc.constant('  ')),
});

describe('edit service against the reference model', () => {
  it('agrees on every outcome, history row and later decision', () => {
    fc.assert(
      fc.property(fc.array(command, { minLength: 10, maxLength: 40 }), (commands) => {
        const demo = demoDatabase();
        try {
          const model = new ReferenceModel(
            parseSeedManifest(structuredClone(demo.manifest)),
            ACTORS,
          );
          const service = createManagementService({ db: demo.db, actors: ACTORS });
          const reader = createEvaluationRepository(demo.db);
          const expectedHistory: unknown[][] = [];
          const storedHistory = demo.db
            .prepare(
              `SELECT id, subject_kind, subject_id, capability_key, actor, operation,
                      "before", "after", reason FROM policy_history ORDER BY id`,
            )
            .raw();
          const snapshot = (value: unknown) => (value === null ? null : JSON.stringify(value));
          for (const step of commands) {
            const subjectKind = step.plan ? 'plan' : 'account';
            const names = step.plan ? PLANS : ACCOUNTS;
            const subjectId =
              step.subject === 6
                ? step.plan
                  ? 'ghost'
                  : 'acct_999999'
                : (names[step.subject % names.length] ?? '');
            const capabilityKey = step.key;
            const fitting = FITTING[capabilityKey] ?? [true];
            const value = step.unfit ?? fitting[step.value % fitting.length] ?? true;
            const current = model.entry(subjectKind, subjectId, capabilityKey);
            const held = current?.revision ?? null;
            const expectedRevision =
              step.token === 'create' ? null : step.token === 'stale' ? (held ?? 0) + 1 : held;
            const removing = step.action === 'remove';
            const revoking = step.action === 'revoke' && !step.plan;
            if (removing && expectedRevision === null) continue;

            const outcome = service.edit({
              capabilityKey,
              expectedRevision,
              actor: step.actor,
              reason: step.reason,
              ...(step.plan
                ? { subjectKind: 'plan', subjectId, after: removing ? null : { value } }
                : {
                    subjectKind: 'account',
                    subjectId,
                    after: removing
                      ? null
                      : revoking
                        ? { effect: 'revoke' }
                        : { effect: 'grant', value },
                  }),
            });
            const common = {
              subjectId,
              capabilityKey,
              actor: step.actor,
              ...(step.reason === null ? {} : { reason: step.reason }),
            };
            const intended = removing
              ? { ...common, action: 'remove', subjectKind, expectedRevision }
              : step.plan
                ? { ...common, action: 'put', subjectKind, value, expectedRevision }
                : {
                    ...common,
                    action: 'put',
                    subjectKind,
                    ...(revoking ? { effect: 'revoke' } : { effect: 'grant', value }),
                    expectedRevision,
                  };
            const id =
              outcome.status === 'committed' ? outcome.policyRevision : model.policyRevision + 1;
            const expected = model.apply(intended as ModelEdit, id);

            if (!expected.ok) {
              expect(outcome).toMatchObject({ status: 'rejected', code: expected.code });
              if (expected.currentEntry !== undefined) {
                expect(outcome).toHaveProperty('currentEntry', expected.currentEntry);
              }
              expect(storedHistory.all()).toStrictEqual(expectedHistory);
              continue;
            }
            expect(outcome).toMatchObject({
              status: expected.changed ? 'committed' : 'no_op',
              entry: expected.entry,
              policyRevision: expected.policyRevision,
            });
            if (outcome.status === 'committed') {
              expect(outcome.created).toBe(expected.status === 201);
            }
            if (expected.history !== null) {
              const event = expected.history;
              expectedHistory.push([
                event.id,
                subjectKind,
                subjectId,
                capabilityKey,
                event.actor,
                event.operation,
                snapshot(event.before),
                snapshot(event.after),
                event.reason,
              ]);
            }
            expect(storedHistory.all()).toStrictEqual(expectedHistory);
          }
          expect(brokenInvariants(demo.db)).toStrictEqual([]);
          for (const accountId of ACCOUNTS) {
            for (const capabilityKey of KEYS) {
              const found = reader.read(accountId, capabilityKey);
              if (found.status !== 'found') throw new Error(found.status);
              expect(model.evaluate(accountId, capabilityKey)).toStrictEqual({
                ok: true,
                body: {
                  accountId,
                  capability: capabilityKey,
                  policyRevision: found.policyRevision,
                  ...resolve(found.input),
                },
              });
            }
          }
        } finally {
          demo.close();
        }
      }),
      {
        seed: Number(process.env['FC_SEED'] ?? 20261213),
        numRuns: 40,
        ...(process.env['FC_PATH'] === undefined ? {} : { path: process.env['FC_PATH'] }),
      },
    );
  });
});
