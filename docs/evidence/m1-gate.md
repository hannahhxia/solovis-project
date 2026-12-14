# M1 gate evidence

The owner approved the gate on 2026-12-13 (`docs/EVIDENCE.md`, M1 gate decision).

Branch `m1-data-resolver`, code at `e883859`. Environment E1 (see `docs/EVIDENCE.md`). **Linux x64 has not run for any commit after `75106af`.**

## Gate items (TASKS §6)

| Item | Evidence |
|---|---|
| Unit, property and independent reference tests | `apps/api/test/domain/`, `tests/domain/resolver.property.test.ts`, `tests/reference/` |
| Real database constraints and triggers | `apps/api/test/persistence/schema.test.ts` |
| No-clobber initialization | `tests/init/initialize.test.ts`, including two concurrent processes and a killed one. A failed run can leave the optional manifest |
| Deterministic seed counts and identity | `apps/api/test/persistence/seed.test.ts` (below) |
| Safe integer round trips | 0, 1 and 9007199254740991 as values and revision: `tests/domain/evaluation-query.test.ts` |
| Indexed coherent read and baseline revision | One statement; query plan below; seeded revision 0 |
| No silent reset or reseed | `db:init` refuses existing files; the startup check never migrates or seeds |
| Oracle independent of production rules | Lint restriction and transitive import check (`npm run verify`) |

## Invariants

| | Evidence at M1 |
|---|---|
| I1, I2 | Schema constraints; domain validation; corrupt-row tests fail closed |
| I3 | Append-only and increasing-ID triggers |
| I4 | **Seed state only** (revision 0, no history). Edited and deleted entries need the M2 write path |
| I5 | Revision read in the same statement; a commit from another connection appears whole |
| I6 | Resolver table and property tests |

## Seed identity

Generator version 1, seed 20261213. Manifest SHA-256:

- demo: `8502b50692010450cb10f7d2127dfcefd73ac68140564c5f32dd052f6bbfd396`
- acceptance: `93ba624894ab67bb725f5b6f2e7df9e7ad5fcbb3898598e760a3f8f859c20f53`

## Evaluation query plan (SQLite 3.54.1, demo database)

```
SEARCH c USING INDEX sqlite_autoindex_capabilities_1 (key=?)
SEARCH a USING INDEX sqlite_autoindex_accounts_1 (id=?) LEFT-JOIN
SEARCH p USING COVERING INDEX sqlite_autoindex_plans_1 (id=?) LEFT-JOIN
SEARCH g USING INDEX sqlite_autoindex_plan_grants_1 (plan_id=? AND capability_key=?) LEFT-JOIN
SEARCH o USING INDEX sqlite_autoindex_account_overrides_1 (account_id=? AND capability_key=?) LEFT-JOIN
SCALAR SUBQUERY 1
SEARCH policy_history
```

## Not covered at M1

No HTTP listener calls the startup check yet (M2-T01). No throughput or latency has been measured. Filesystems without hard links are simulated, and power loss is not tested.
