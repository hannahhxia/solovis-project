# M2 gate record (M2-T06) — proposed, awaiting the owner

13 December 2026. Evidence: [m2-feasibility.md](m2-feasibility.md), criteria fixed beforehand in [m2-feasibility-plan.md](m2-feasibility-plan.md).

## Recommendation: go

Proceed to M3 and M4 with the selected stack and architecture. No target, guarantee, contract, durability setting or cost changes.

| Predeclared criterion | Result, 12 runs |
|---|---|
| ≥2,000 successful evaluations/s | 2,049.8–2,049.9 |
| p50/p95/p99 ≤5/10/20 ms from dispatch | worst 0.67 / 1.85 / 4.80 |
| Same from due time | worst 1.59 / 3.26 / 8.44 |
| No unexpected status, drop or missed deadline; edits succeed | none; 90 of 90 edits |
| Checker passes; reads overlap both edit kinds | pass; thinly (7–12 affected reads per kind per 15 s) |

- **Query and index:** the evaluation query uses indexes throughout and did not slow with 10,000 more history rows. No tuning is needed.
- **Transactions and locks:** COMMIT p99 0.13 ms against the 25 ms busy timeout, which is kept. A 20 ms foreign lock is waited out; 50 ms returns 503 without saving.
- **Checker:** revision-indexed replay through the independent model works on live traces of acceptance size. It is a prototype: one serialized writer, no ambiguous outcomes, no history API or headers, and it accepts a trace with no overlap, so the runner must enforce coverage.
- **Limits:** 15 s windows, battery power, one macOS machine. M2 did not run the 60 s acceptance run or Linux.

## Proposed D7 amendment (dated 13 December 2026)

To be added to `TECHNICAL_DESIGN.md` D7 only if the owner approves.

1. **Targets:** unchanged, and no longer provisional.
2. **Reference machine:** MacBookPro18,1, Apple M1 Pro (10 cores), 16 GiB, macOS 14.4.1, Node 26.15.0, SQLite 3.54.1, local disk, loopback. Power source is recorded with each run.
3. **Validity minima** for the 60 s run. A run below any of them is invalid evidence, not a pass, and the runner enforces them.

An **affected read** of an edit is a successful read of the edited capability whose answer the edit could change: for an override edit, by that account; for a plan edit, by any account on that plan whose decision does not come from an override. It **overlaps** the edit if its dispatch-to-completion interval and the edit's intersect, ends included. An **acknowledged edit** is one answered 200 or 201.


| Minimum | Seen at M2 (15 s) | Why this number |
|---|---|---|
| Every acknowledged edit: ≥50 affected reads completed in the second before it, and ≥50 started in the second after it | fewest 89 | a little over half the lowest seen |
| Each edit kind: ≥10 affected reads overlapping an edit, over the whole run (not per edit) | 7–12 per run | a 60 s run has four times the edits, so about 28 or more are expected; up to half the edits had none, so no per-edit minimum |
| Each of the 12 type × source × outcome combinations: ≥10 reads | rarest 7 | about 28 expected in 60 s |

The minima do not require reads on both sides of a new revision during one edit: the workload produces that too rarely to demand it. M5's process tests must show visibility during edits.

## Carried forward

| Item | Task |
|---|---|
| Protocol-level refusals of a PUT lack `details.outcome` | M3-T03 |
| Set and verify client keep-alive; record the decision mix; enforce the minima | M5-T02 |
| Checker: history API, response headers, duplicate JSON keys, removals, ambiguous outcomes | M5-T03, M5-T04 |
| Linux CI has not run on any M2 commit (nothing pushed) | owner |
| Show visibility *during* an edit, not only immediately after it | M5-T01 |
| Pass the configured actors to the checker; a trace with no reads must not pass | M5-T02, M5-T04 |
| No minimum is proposed for reads of unaffected control entries | M5-T02 |
