/** The checker rejects a wrong starting state even when the trace agrees with itself (O26). */
import { expect, it } from 'vitest';
import { checkSeedBaseline } from '../../benchmarks/load/baseline.ts';
import { demoDatabase } from '../support/policy-db.ts';

it('rejects a wrong seed assignment even when every policy row still matches', () => {
  const demo = demoDatabase();
  try {
    expect(() => checkSeedBaseline(demo.file, demo.manifest)).not.toThrow();
    const plan = demo.db
      .prepare("SELECT plan_id FROM accounts WHERE id = 'acct_000001'")
      .pluck()
      .get() as string;
    expect(
      demo.db.prepare("UPDATE accounts SET plan_id = 'free' WHERE id = 'acct_000001'").run()
        .changes,
    ).toBe(1);
    expect(() => checkSeedBaseline(demo.file, demo.manifest)).toThrow(/accounts/);

    // History must be empty before the first edit, even when every policy row matches.
    demo.db.prepare("UPDATE accounts SET plan_id = ? WHERE id = 'acct_000001'").run(plan);
    demo.db
      .prepare(
        `INSERT INTO policy_history (at, actor, subject_kind, subject_id, capability_key, operation, "before", "after", reason)
         SELECT '2026-12-13T00:00:00.000Z', actor, 'plan', plan_id, capability_key, 'delete', json_object('value', json(value)), NULL, 'seeded by the test'
         FROM plan_grants, (SELECT 'demo-admin-1' AS actor) LIMIT 1`,
      )
      .run();
    expect(() => checkSeedBaseline(demo.file, demo.manifest)).toThrow(/policy_history/);
  } finally {
    demo.close();
  }
});
