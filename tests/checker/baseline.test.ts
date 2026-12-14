import { expect, it } from 'vitest';
import { checkSeedBaseline } from '../../benchmarks/load/baseline.ts';
import { demoDatabase } from '../support/policy-db.ts';

it('rejects a wrong seed assignment even when every policy row still matches', () => {
  const demo = demoDatabase();
  try {
    expect(() => checkSeedBaseline(demo.file, demo.manifest)).not.toThrow();
    expect(
      demo.db.prepare("UPDATE accounts SET plan_id = 'free' WHERE id = 'acct_000001'").run()
        .changes,
    ).toBe(1);
    expect(() => checkSeedBaseline(demo.file, demo.manifest)).toThrow(/accounts/);
  } finally {
    demo.close();
  }
});
