// M5-T06: the checkpoint experiment does what its report says, on the demo data
// at a low rate. No timing is judged here.
import { describe, expect, it } from 'vitest';
import { experiment } from '../../benchmarks/checkpoint/experiment.ts';

describe('the checkpoint experiment', () => {
  it('checkpoints an accumulated WAL under reads, beside a control without one', async () => {
    const result = await experiment({
      profile: 'demo',
      rate: 100,
      seconds: 1,
      trials: 1,
      edits: [20],
      fromSource: true,
    });
    expect(result.settings).toMatchObject({
      journal_mode: 'wal',
      synchronous: 2,
      wal_autocheckpoint: 0,
    });
    expect(result.complete).toBe(true);
    const [measured, control] = result.trials;
    expect(measured).toMatchObject({ checkpoint: true, reads: 100, failed: 0 });
    expect(measured?.walBytes).toBeGreaterThan(20 * 4096);
    expect(measured?.pages?.checkpointed).toBeGreaterThan(20);
    expect(measured?.checkpointMs).toBeGreaterThan(0);
    expect(measured?.nearTrigger.count).toBeGreaterThan(0);
    expect(control).toMatchObject({ checkpoint: false, pages: null, checkpointMs: null });
  }, 60_000);
});
