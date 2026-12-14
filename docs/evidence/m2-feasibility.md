# M2 feasibility results (M2-T05)

Criteria: [m2-feasibility-plan.md](m2-feasibility-plan.md), committed (`f9373b1`) before any measurement. Code measured, built: `365e35a` for set 1 and the SQLite probes, `a9cee15` for set 2 and the headroom probes. Reference machine as in the plan, **on battery power for every run**. 13 December 2026.

These are 15 s feasibility runs, not R2 acceptance.

```bash
npm run build && node benchmarks/load/run.ts --edits on   # or off
node --conditions=source --import ./tests/support/ts-resolve.mjs benchmarks/feasibility/sqlite.ts
```

Raw traces, reports and logs are under the ignored `var/` directory. A first attempt started no load run at all (the shell could not create the log files), so no result was dropped.

## Load runs (100,000 accounts, 2,050 offered reads/s, 15 s window)

Two sets of six runs, all reported, on unchanged criteria. An independent review of set 1 found the harness reported overlap too generously, dropped due times from traces, counted queue wait as scheduling lateness, and did not gate warm-up failures or the checker on reads-only runs. Set 2 repeats all six with those fixed (`a9cee15`).

Both sets reported 30,750 successful reads per run, 2,049.8–2,049.9/s inside the window, and 15 acknowledged edits where scheduled. These are historical figures from the original harness. Set 1 is exploratory because several validity checks were absent. The corrected gate evaluates generator lag for every run.

| Run | From dispatch | From due time | Edits p50 / max | Generator p99 lateness / loop delay | Server loop delay p99 / max |
|---|---|---|---|---|---|
| 1, edits | 0.57 / 1.36 / 3.06 / 16.31 | 1.42 / 2.57 / 6.95 / 17.71 | 2.75 / 14.50 | 3.90 / 2.75 | 1.08 / 21.52 |
| 2, edits | 0.63 / 1.65 / 3.46 / 12.98 | 1.57 / 2.90 / 7.51 / 15.97 | 3.49 / 14.84 | 4.26 / 3.99 | 1.42 / 20.65 |
| 3, edits | 0.63 / 1.72 / 3.82 / 14.24 | 1.57 / 2.97 / 7.58 / 16.03 | 3.22 / 13.34 | 4.38 / 3.28 | 1.99 / 24.93 |
| 1, reads only | 0.60 / 1.60 / 3.15 / 19.08 | 1.47 / 2.85 / 7.71 / 23.40 | — | 4.92 / 4.09 | 1.06 / 27.88 |
| 2, reads only | 0.66 / 1.74 / 3.28 / 13.31 | 1.57 / 3.12 / 7.73 / 14.66 | — | 4.84 / 3.67 | 1.79 / 26.57 |
| 3, reads only | 0.66 / 1.85 / 3.82 / 14.69 | 1.58 / 3.26 / 8.03 / 16.72 | — | 4.94 / **5.07** | 2.03 / 22.23 |
| 4, edits | 0.65 / 1.76 / 4.27 / 15.31 | 1.59 / 3.03 / 7.91 / 17.00 | 3.13 / 16.07 | 4.18 / 3.98 | 2.04 / 22.44 |
| 5, edits | 0.63 / 1.68 / 3.93 / 14.43 | 1.57 / 2.94 / 7.94 / 15.59 | 3.02 / 15.16 | 4.36 / 4.57 | 1.89 / 21.85 |
| 6, edits | 0.63 / 1.71 / 4.80 / 15.14 | 1.57 / 3.05 / 8.02 / 18.44 | 2.92 / 15.95 | 4.27 / 5.00 | 1.76 / 21.34 |
| 4, reads only | 0.65 / 1.80 / 3.91 / 14.32 | 1.56 / 3.22 / 8.44 / 17.74 | — | 4.89 / 4.76 | 2.03 / 19.21 |
| 5, reads only | 0.67 / 1.77 / 3.68 / 15.38 | 1.58 / 3.12 / 7.90 / 18.04 | — | 4.67 / **5.11** | 1.76 / 19.36 |
| 6, reads only | 0.66 / 1.72 / 3.28 / 12.55 | 1.57 / 3.02 / 7.72 / 13.57 | — | 4.62 / 4.18 | 1.84 / 19.64 |

Two reads-only runs exceeded the generator's 5 ms loop-delay bound. Run 3 is exploratory with set 1. Run 5 is inconclusive under the predeclared bound even though its reported latency figures were within target. Generator lag can alter dispatch and overlap as well as measured latency. Server CPU was 9.2–10.0 s per run (startup, warm-up and window), resident memory 221–279 MB. Server loop delay covers the server's whole life.

### Coverage of the entries being edited

Counted only over reads an edit could change (set 2; set 1 traces, recounted the same way, give 7–12 overlapping reads per kind):

| Run | Plan: overlapping reads / edits with none | Override: overlapping reads / edits with none |
|---|---|---|
| 4 | 9 / 4 of 8 | 10 / 1 of 7 |
| 5 | 7 / 4 of 8 | 8 / 2 of 7 |
| 6 | 10 / 2 of 8 | 9 / 2 of 7 |

Every edit had at least 89 affected reads in the second before it and in the second after it. All 12 combinations of value type, determining source and outcome were read, the rarest 7 times. **Overlap is thin:** in set 2, no run had reads on both sides of the new revision during a plan edit, and override edits had that once per run. This load test is weak evidence for visibility *during* an edit; the process tests in M5 have to carry that.

## Where the time goes

- **Generator, about half of due-time latency at the median.** From due time is 0.9 ms above from dispatch at p50, and scheduling lateness p50 is 0.76–0.78 ms. Queue wait is small (p99 under 0.5 ms).
- **Server headroom.** Two separate probes, not acceptance evidence, offered 4,000 and 8,000 reads/s with edits (10 s warm-up, 15 s window). At 4,000/s everything succeeded (from-due p99 6.19 ms). At 8,000/s the measured window succeeded in full (6.89 ms) but 223 of 80,000 warm-up reads failed, all before reaching the server (it answered nothing but 200 and 201), so that probe **does not meet the criteria**. The client's limits (128 in flight, 256 queued) were evidently exceeded during warm-up; whether a cold server or the generator caused it was not established.
- **Server CPU.** 11.6 s at 4,000/s and 14.1 s at 8,000/s against about 10 s at 2,050/s, so roughly 30 µs for each extra request: the same order as the 35 µs query measured below. All requests run on one thread.
- **Unexplained:** the largest server loop delay was 19–28 ms in every measured run. It did not move p99; only the maximum is recorded and its cause was not traced.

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
- Connection reuse: the client is Node's `fetch` with its default pool, at most 128 requests in flight. Keep-alive timing was neither set nor verified, against M2-T05's scope.
- Removal edits (no route until M3) and competing writers under load.
- A checkpoint's effect on tail latency under HTTP load; only its duration was timed.
- Capture and serialization overhead were not isolated; they are inside the measured figures. Serialization alone was about 0.55 µs per response (M2-T01 micro-measure).

## Corrected repeat and coverage rehearsal

Code at `bd86b7c6b09e87de57af4debf8cb69704af8ba2a` on the reference Mac, on battery power. The integrated gate passed with 1,324 tests in 25 files. Live HTTP replay checked 488 reads and 9 writes with zero unchecked exchanges.

After `npm run verify` builds the service, run the following sequentially from the repository root.

```bash
node tests/checker/live-capture.ts
for round in 1 2 3; do
  for mode in off on; do
    node benchmarks/load/run.ts --edits "$mode" --out "var/m2-followup/$round-$mode"
  done
done
node benchmarks/load/run.ts --edits on --duration 60 --out var/m2-followup/rehearsal
node --conditions=source --import ./tests/support/ts-resolve.mjs benchmarks/feasibility/sqlite.ts
```

The follow-up ran in a separate checkout, before the commit was made, with code files identical to it. Its raw data is copied to the ignored `var/m2-followup/` here.

All six corrected 15-second runs exited 0 with a passing checker and no warm-up failures, measured drops, or late completions. Each used the 100,000-account profile, 10 seconds of warm-up, and 30,750 measured reads. Each mixed run completed 15 changes. Figures are rounded for display only.

| Run | Reads/s | Dispatch p50/p95/p99 (ms) | Due p50/p95/p99 (ms) | Generator lateness / loop-delay p99 (ms) | Plan / override edits with overlap |
| --- | ---: | --- | --- | --- | --- |
| 1, reads only | 2049.87 | 0.44 / 1.36 / 2.98 | 1.24 / 2.56 / 5.40 | 2.76 / 2.60 | 0 / 0 |
| 1, edits | 2049.80 | 0.46 / 1.15 / 2.51 | 1.24 / 2.34 / 4.77 | 2.12 / 2.05 | 4 / 4 |
| 2, reads only | 2049.93 | 0.46 / 1.37 / 2.61 | 1.25 / 2.53 / 4.98 | 2.62 / 3.29 | 0 / 0 |
| 2, edits | 2049.80 | 0.45 / 1.43 / 2.85 | 1.24 / 2.60 / 4.83 | 2.31 / 1.89 | 5 / 7 |
| 3, reads only | 2049.80 | 0.44 / 1.41 / 2.68 | 1.25 / 2.59 / 4.83 | 2.57 / 1.97 | 0 / 0 |
| 3, edits | 2049.93 | 0.45 / 1.35 / 3.26 | 1.24 / 2.54 / 5.34 | 2.56 / 2.16 | 3 / 4 |

The 60-second rehearsal exited 0 at 2,049.98 reads/s and 5.59 ms due-time p99. It completed 123,000 reads and 60 changes. Plan overlaps covered 23 distinct reads across 19 edits. Override overlaps covered 22 reads across 18 edits. The minima across all edits were 168 affected reads before and 84 after, and the rarest decision combination occurred 31 times. All three candidate coverage rules held on this run. This was a coverage rehearsal. The final acceptance run and its remaining evidence requirements stay under M5.

In the corrected SQLite probe, the nominal 5 ms and 20 ms groups returned 20 successful edits each, with release observed before the response. These do not isolate the server-side wait. The 50 ms and 100 ms groups held the lock through the HTTP response. Each returned 20 storage-unavailable rejections with confirmed non-commit, unchanged target policy, and unchanged history revision. COMMIT p99 was 0.218 ms. TRUNCATE succeeded with busy, log, and checkpointed all zero, emptying a 5,154,152-byte WAL in 0.89 ms. Mean evaluation reads were 36.33 and 35.63 µs before and after adding 10,000 history rows. Auto-checkpoint was disabled only while accumulating the WAL for the isolated checkpoint probe.

Exit-status probes returned 2 for a warmed-up reads-only run deliberately offered at 500 reads/s, with all criteria except throughput passing. Invalid CLI configuration returned 3. A separate cold 100 reads/s probe returned 3 because it also exceeded the generator lateness bound.

Linux x64 was not run. Client keep-alive configuration and verification remain open.
