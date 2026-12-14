# M2 feasibility results (M2-T05)

Criteria: [m2-feasibility-plan.md](m2-feasibility-plan.md), committed (`f9373b1`) before any measurement. Code measured: `365e35a`, built. Reference machine as in the plan, **on battery power for every run**. 13 December 2026.

These are 15 s feasibility runs, not R2 acceptance.

```bash
npm run build && node benchmarks/load/run.ts --edits on   # or off
node --conditions=source --import ./tests/support/ts-resolve.mjs benchmarks/feasibility/sqlite.ts
```

Raw traces, reports and logs are under the ignored `var/` directory. A first attempt started no load run at all (the shell could not create the log files), so no result was dropped.

## Load runs (100,000 accounts, 2,050 offered reads/s, 15 s window)

Every run: 30,750 of 30,750 reads successful, 2,049.9/s in the window, no drop, missed deadline or unexpected status, warm-up 20,500 reads without failure. Latency in ms as p50 / p95 / p99 / max.

| Run | From dispatch | From due time | Edits (p50 / max ms) | Reads overlapping plan / override edits | Generator p99 lateness / loop delay | Server loop delay p99 / max | Verdict |
|---|---|---|---|---|---|---|---|
| 1, edits | 0.57 / 1.36 / 3.06 / 16.31 | 1.42 / 2.57 / 6.95 / 17.71 | 15 of 15 (2.75 / 14.50) | 78 / 95 | 3.90 / 2.75 | 1.08 / 21.52 | meets |
| 2, edits | 0.63 / 1.65 / 3.46 / 12.98 | 1.57 / 2.90 / 7.51 / 15.97 | 15 of 15 (3.49 / 14.84) | 103 / 88 | 4.26 / 3.99 | 1.42 / 20.65 | meets |
| 3, edits | 0.63 / 1.72 / 3.82 / 14.24 | 1.57 / 2.97 / 7.58 / 16.03 | 15 of 15 (3.22 / 13.34) | 98 / 99 | 4.38 / 3.28 | 1.99 / 24.93 | meets |
| 1, reads only | 0.60 / 1.60 / 3.15 / 19.08 | 1.47 / 2.85 / 7.71 / 23.40 | — | — | 4.92 / 4.09 | 1.06 / 27.88 | meets |
| 2, reads only | 0.66 / 1.74 / 3.28 / 13.31 | 1.57 / 3.12 / 7.73 / 14.66 | — | — | 4.84 / 3.67 | 1.79 / 26.57 | meets |
| 3, reads only | 0.66 / 1.85 / 3.82 / 14.69 | 1.58 / 3.26 / 8.03 / 16.72 | — | — | 4.94 / **5.07** | 2.03 / 22.23 | meets |

The checker passed all six traces. The generator's own scheduling runs close to the 5 ms bound set for it, and exceeded it once; that can only inflate the latencies above, which are within target. Server CPU was about 9.7 s per run (warm-up and window together), resident memory 226–278 MB. Target comparison: p99 from the due time is 6.95–8.03 ms against 20 ms.

## SQLite probes

Settings read back: WAL, `synchronous=FULL` (2), `fullfsync=0`, `checkpoint_fullfsync=0`, busy timeout 25 ms, auto-checkpoint 1000 pages.

- **COMMIT** (300 plan edits, in process): p50 0.081, p95 0.114, p99 0.130, max 0.302 ms. With `fullfsync` off, macOS does not flush the drive cache, so this is not the cost of power-loss durability.
- **Independent process holding the write lock**, 20 HTTP edits each:

| Held for | Result | p50 / max ms |
|---|---|---|
| 5 ms | all saved | 12.0 / 33.7 |
| 20 ms | all saved | 32.7 / 33.3 |
| 50 ms | all 503 | 32.5 / 53.9 |
| 100 ms | all 503 | 32.4 / 32.8 |

- **Checkpoint:** 300 edits left a 5.2 MB WAL with auto-checkpoint off (that step only); one `TRUNCATE` checkpoint took 1.02 ms.
- **Evaluation query:** every table is searched by index, and `MAX(id)` is a search of `policy_history`, not a scan. 50,000 reads averaged 35.1 µs with 640 history rows and 34.5 µs with 10,640.

## Not shown

- Sustained load: 15 s windows only; the 60 s run and its full report are M5.
- Mains power, Linux, or any other machine.
- Removal edits (no route until M3) and competing writers under load.
- A checkpoint's effect on tail latency under HTTP load; only its duration was timed.
- Capture and serialization overhead were not isolated; they are inside the measured figures. Serialization alone was about 0.55 µs per response (M2-T01 micro-measure).
