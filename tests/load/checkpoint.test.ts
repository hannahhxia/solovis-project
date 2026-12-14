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
    expect(result.trials.map((t) => [t.pattern, t.checkpoint, t.reads, t.failed])).toEqual([
      ['one row', true, 100, 0],
      ['one row', false, 100, 0],
      ['spread', true, 100, 0],
      ['spread', false, 100, 0],
    ]);
    const [hot, control, spread] = result.trials;
    expect(hot?.walBytes).toBeGreaterThan(20 * 4096);
    expect(hot?.checkpointMs).toBeGreaterThan(0);
    expect(hot?.nearTrigger.count).toBeGreaterThan(0);
    expect(control).toMatchObject({ pages: null, checkpointMs: null });
    // The same number of edits changes more pages when spread out, even here.
    expect(spread?.distinctPages).toBeGreaterThan(hot?.distinctPages ?? 0);
    expect(hot?.distinctPages).toBeLessThan(20);
  }, 60_000);
});
