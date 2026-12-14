# M2 gate record (M2-T06) — approved by the owner

13 December 2026. Evidence: [m2-feasibility.md](m2-feasibility.md), criteria fixed beforehand in [m2-feasibility-plan.md](m2-feasibility-plan.md).

## Recommendation

Recommend go for the M2 feasibility checkpoint on the selected stack and durability settings. All six corrected 15-second runs passed on the reference Mac. **Approved by the owner on 13 December 2026:** go, the M2 gate passed, and the D7 amendment below adopted.

Set 1 is exploratory because its harness did not apply the corrected overlap, warm-up, and checker rules. In set 2, the reads-only run with generator p99 loop delay of 5.11 ms is inconclusive under the predeclared 5 ms limit. Earlier timing samples are retained in [the feasibility report](m2-feasibility.md). The follow-up uses one common arrival origin, a precomputed schedule, an independently checked seed baseline, and an unrounded verdict that checks the generator bound in every run.

The earlier 20 ms trial demonstrates a successful edit during a nominal lock experiment. It does not isolate how long the server actually waited. The follow-up distinguishes timed short holds from a lock held until the rejection response arrived, and checks policy and history after each rejection.

The [corrected repeats and coverage rehearsal](m2-feasibility.md#corrected-repeat-and-coverage-rehearsal) report the measurements and commands.

## Comparison with the predeclared criteria

Corrected runs at `bd86b7c`: six of 15 s and one 60 s rehearsal. Worst value across the six is shown.

| Criterion | Six 15 s runs | 60 s rehearsal |
| --- | --- | --- |
| ≥2,000 successful evaluations/s | 2,049.8 at least | 2,049.98 |
| p50/p95/p99 ≤5/10/20 ms from dispatch | 0.46 / 1.43 / 3.26 | 0.51 / 1.41 / 3.03 |
| Same from due time | 1.25 / 2.60 / 5.40 | 1.34 / 2.63 / 5.59 |
| No unexpected status, drop or missed deadline; every edit succeeds | none; 45 of 45 | none; 60 of 60 |
| Checker passes; reads overlap both edit kinds | pass; 6–9 reads per kind per run | pass; 23 plan, 22 override |
| Generator p99 lateness and loop delay ≤5 ms | 2.76 and 3.29 at most | 2.79 and 3.08 |

- **Query and index:** indexed throughout, and no slower with 10,000 more history rows. No tuning is needed.
- **Transactions and locks:** COMMIT p99 0.218 ms against the 25 ms busy timeout, which is kept. A lock held until the response gives 503 with nothing saved.
- **Checker:** revision-indexed replay through the independent model works at rehearsal size. It remains a prototype for one serialized writer.
- **Limits:** battery power and one macOS machine. No Linux run. The rehearsal is not R2 acceptance.

## D7 amendment (adopted)

Now part of `TECHNICAL_DESIGN.md` D7, which is the authority. The throughput and latency numbers are unchanged and no longer provisional. The reference machine is MacBookPro18,1 (Apple M1 Pro, 16 GiB, macOS 14.4.1, Node 26.15.0, SQLite 3.54.1); record the power source on every run.

**The minima below are fixed for the M5 acceptance run.** A run below any of them is invalid evidence, not a pass. Changing one needs the owner, before the run it applies to.

An affected read of an override edit is a successful read of that account and capability. For a plan edit, it is a successful read of that capability for an account on that plan whose decision does not come from an override. Count only checker-validated evidence. Overlap means that the dispatch-to-completion read interval intersects the write interval. Count each read at most once per edit kind. Count only real changes acknowledged with 200 or 201.

| Minimum for a 60-second measured run | Purpose |
| --- | --- |
| Every acknowledged edit has at least 50 affected reads completed in the second before dispatch and 50 affected reads started in the second after acknowledgement, with the latter reporting the edit revision or newer | Require coverage on both sides of every acknowledged edit |
| Each edit kind has at least 10 distinct overlapping affected reads across at least 3 distinct edits with overlap | Keep one slow edit from satisfying the entire overlap floor |
| Each of the 12 valid type × source × outcome combinations has at least 10 reads | Require coverage beyond the common outcomes |

The before/after windows are clipped to the measured window. Edits start at nominal half-second offsets, so the first and last windows may be shorter than one second. Apply the same counts to those windows. Do not borrow warm-up reads or reads that start in drain. The overlap floors test workload exposure. They cannot establish that a single edit was observed from both sides of its revision. Report the per-edit distribution and use controlled M5 process tests to demonstrate that transition.

## Carried forward

| Item | Task |
|---|---|
| Protocol-level refusals of a PUT lack `details.outcome` | M3-T03 |
| Set and verify client keep-alive; record the decision mix; enforce the minima | M5-T02 |
| Checker: history API, response headers, duplicate JSON keys, removals, ambiguous outcomes | M5-T03, M5-T04 |
| Linux CI has not run on any M2 commit (nothing pushed) | owner |
| Show visibility *during* an edit, not only immediately after it | M5-T01 |
| Require independent arrival schedules and configured actors for M5 acceptance; the prototype can also replay diagnostic traces without a schedule | M5-T02, M5-T04 |
| No minimum is proposed for reads of unaffected control entries | M5-T02 |
