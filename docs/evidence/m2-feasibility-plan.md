# M2 feasibility: criteria recorded before measuring (M2-T05)

Written and committed before any load or timing run. Changing anything here after a result is a retrospective change and needs the owner.

## Reference machine

MacBook Pro (MacBookPro18,1), Apple M1 Pro, 10 cores, 16 GiB, macOS 14.4.1 (arm64), Node 26.15.0, better-sqlite3 13.2.0 (SQLite 3.54.1), local APFS disk. Power source is recorded with each run; runs on battery are reported as such. The load generator, the server and the other applications on the machine share these cores.

## Workload

- Acceptance profile: 100,000 accounts, 5 plans, 50 capabilities, 125 grants, 20,000 overrides; a new database each run.
- Real HTTP on loopback against the built server, settings unchanged (WAL, `synchronous=FULL`, 25 ms busy timeout).
- 10 s warm-up reads, drained; then a 15 s measured window at 2,050 offered reads/s, open loop, at most 128 in flight and 256 queued, 2 s deadline from the due time.
- 25% of reads on hot pairs (the edited entries and unaffected controls), 75% deterministic pseudo-random known pairs.
- **With edits:** one serialized writer, one real change per second, alternating plan and override. **Without edits:** the same reads and no writer.
- Every request and response is captured. **Three runs of each configuration, all reported.**

## Go criteria (all, in every run)

1. At least 2,000 successful evaluations/s, counted as completions inside the 15 s window.
2. p50 ≤ 5 ms, p95 ≤ 10 ms, p99 ≤ 20 ms, both from dispatch and from the due time.
3. No unexpected status, drop, timeout or missed deadline; every scheduled edit succeeds.
4. With edits: the trace passes the independent checker, and reads overlap edits of both kinds.

A miss is not a go: tune query, index or transaction length first (D10) and repeat, reporting both.

**Inconclusive rather than fail:** if the generator's own p99 scheduling lateness or event-loop delay exceeds 5 ms, the generator, not the server, may set the numbers. Report it as such.

## Also reported, without a pass mark

COMMIT duration distribution (production settings) against the 25 ms busy timeout; edits against an independent process holding the write lock for 5, 20, 50 and 100 ms; WAL size and one timed checkpoint; the evaluation query plan and read time with 10,000 history rows; server CPU, memory and event-loop delay.

These are feasibility measurements over 15 s. They are not R2 acceptance, which is the 60 s run at M5.
