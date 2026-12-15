# Evidence index

This is the single index of verification evidence (AGENTS.md §5; TASKS.md §1 and §11). The lead, or the designated tracker editor, maintains it, and M5-T07 audits it for completeness.

**Conventions**

- Each task or claim gets one entry: the commands run, the environment, the actual exit status and result, the artifact path, the commit and the reviewer or decision.
- Longer sanitized reports go in [`docs/evidence/`](evidence/) and are linked from here.
- Raw traces, temporary databases and logs stay in the ignored `var/` directory.
- Agents report **Ready for verification**. Only the human owner/lead approves **Verified**, after integrated evidence and any required review. Status is tracked in the TASKS.md index, not here.
- A check is recorded as passed only if it was actually executed and its output inspected. Unrun checks are listed as unrun.
- An entry's commit is the commit that contains the work. Where a commit cannot name its own SHA, the tracker editor adds it in a later commit.

## Environments

| ID | Machine | OS / architecture | Runtime | Notes |
|---|---|---|---|---|
| E1 | Owner's laptop, Apple M1 Pro | macOS 14.4.1 (23E224), arm64 | Node 26.15.0 official `darwin-arm64` build (SHA-256 verified against nodejs.org `SHASUMS256.txt`), npm 11.21.3 | Installed user-locally and put on `PATH` per command. The machine's default `node` is 17.2.0 x86_64 under Rosetta and is **not** used. git 2.34.1. No Docker. GitHub CLI not installed. |
| E2 | GitHub Actions runner, Ubuntu 24.04 | Linux x64 | Node 26.15.0 (`.nvmrc`) | Private repository. First passing run: [49188669616](https://github.com/hannahhxia/solovis-project/actions/runs/49188669616) at `961cc2f`, as reported in the owner's handoff. |

## M0 — Foundation

| Task / claim | Commands and method | Environment | Actual result | Artifact | Commit | Reviewer / decision |
|---|---|---|---|---|---|---|
| M0-T01 canonical documents unchanged | `shasum -a 256` source vs repository copy, all seven documents | E1 | Identical (7/7) | [m0-t01-repository-setup.md §1](evidence/m0-t01-repository-setup.md) | `28b17b4`, `c112e8b` | Approved by owner 2026-12-13 |
| M0-T01 README first line exact (R3.4) | `head -n1 README.md \| xxd` | E1 | `reqs not read` + LF, no BOM or trailing whitespace | [§2](evidence/m0-t01-repository-setup.md) | `28b17b4`, `c112e8b` | Approved by owner 2026-12-13 |
| M0-T01 ignore rules | `git check-ignore` on 21 representative paths | E1 | 21/21 as expected | [§3](evidence/m0-t01-repository-setup.md) | `28b17b4`, `c112e8b` | Approved by owner 2026-12-13 |
| M0-T01 instruction loading (Claude Code) | Headless CLI check; no-tool subagent diagnostic | E1 | CLI not logged in (not run). Subagent: `NOT LOADED`. **Unresolved**; mitigated by explicit "read AGENTS.md" instruction in every delegated prompt. | [§4](evidence/m0-t01-repository-setup.md) | `28b17b4`, `c112e8b` | Approved by owner 2026-12-13 |
| M0-T01 private hosting and push | `git ls-remote origin` | E1 | Private remote exists; `m0-foundation` pushed, remote head `961cc2f` | [§5](evidence/m0-t01-repository-setup.md) | `961cc2f` | Approved by owner 2026-12-13 |
| M0-T02 runtime pin and candidate verification | Official Node index; tarball SHA-256; `node --version`, `npm --version` | E1 | Node 26.15.0 (LTS, security release 2026-12-07, newest 26.x) arm64 and npm 11.21.3 verified | [m0-t02-runtime-and-dependencies.md](evidence/m0-t02-runtime-and-dependencies.md) | `0f0c590` | Approved by owner 2026-12-13 |
| M0-T02 clean install, typecheck and build | Clean `npm ci`; `tsc -p` ×5; `npm run build` | E1 | All exit 0; no install scripts run (better-sqlite3 and fsevents explicitly denied) | [compatibility notes](evidence/m0-t02-runtime-and-dependencies.md) | `0f0c590` | Approved by owner 2026-12-13 |
| M0-T02 dependency security review | `npm audit`; `npm audit signatures` | E1 | 0 vulnerabilities; 259/259 verified registry signatures, 130 attestations | [compatibility notes](evidence/m0-t02-runtime-and-dependencies.md) | `0f0c590` | Approved by owner 2026-12-13 |
| M0-T02 source-aware parser capability (D13) | `node scripts/probes/json-source-parser.ts` | E1 | 25/25 PASS; `context.source` exposes raw tokens through JSON.parse and secure-json-parse; poisoning protection retained | [compatibility notes](evidence/m0-t02-runtime-and-dependencies.md) | `0f0c590` | Approved by owner 2026-12-13 |
| M0-T02 stack smoke (TS/HTTP) | `node scripts/probes/stack-smoke.ts` | E1 | PASS: better-sqlite3 native load (SQLite 3.54.1); Fastify + TypeBox over real loopback HTTP (200 / 400) | [compatibility notes](evidence/m0-t02-runtime-and-dependencies.md) | `0f0c590` | Approved by owner 2026-12-13 |
| M0-T03 native SQLite, macOS arm64 | `node scripts/probes/sqlite-compat.ts` | E1 | 33/33 PASS after review correction F6 (originally 30/30): SQLite 3.54.1 (≥ 3.51.3 WAL-reset fix; no listed CVE affects it); STRICT, JSON, WAL, FULL, FK, recursive triggers, commit/rollback, WAL read, busy, TRUNCATE checkpoint | [m0-t03-native-sqlite.md](evidence/m0-t03-native-sqlite.md) | `2153a42`, `ce19d11` | Approved by owner 2026-12-13 |
| M0-T03 native SQLite, Linux x64 | Same probe through `npm run verify` in CI | E2 | **PASS** in CI: native SQLite 3.54.1, clean `npm ci`, `npm run verify` passing. Reported from the run logs in the owner's handoff; the tracker editor could not open the run (private, not signed in) | [CI run](https://github.com/hannahhxia/solovis-project/actions/runs/49188669616) | `961cc2f` | Approved by owner 2026-12-13 |
| M0-T04 verify passes on scaffold | `npm run verify` | E1 | exit 0: README, Prettier, typecheck ×5, ESLint (0 problems), Vitest 27/27, probes, build | [m0-t04-quality-gates.md](evidence/m0-t04-quality-gates.md) | `2c7d9d6`, `d02f057` | Approved by owner 2026-12-13 |
| M0-T04 verify fails on deliberate violations | `npm run verify:negative` | E1 | 7/7 as expected: README → `check:readme`; format → `format:check`; type → `typecheck`; truthiness and oracle import → `lint`; failing test → `test` | [m0-t04-quality-gates.md](evidence/m0-t04-quality-gates.md) | `2c7d9d6`, `d02f057` | Approved by owner 2026-12-13 |
| M0-T04 oracle import restriction fires | `tests/tooling/import-restrictions.test.ts` and `oracle-independence.test.ts` (in `npm test`) | E1 | 30 lint cases and 26 transitive-graph cases pass after review finding F1 and gate-audit finding 1; known bypasses are rejected. A guardrail against coupling by static analysis, not a sandbox: a computed loader name would evade it | [m0-t04-quality-gates.md](evidence/m0-t04-quality-gates.md) | `2c7d9d6`, `d02f057`, `03662d6` | Approved by owner 2026-12-13 |
| M0-T04 CI runs `npm run verify` (Linux x64) | `.github/workflows/ci.yml` | E2 | **PASS** at `961cc2f` on Ubuntu 24.04 with Node 26.15.0. Reported from the run logs in the owner's handoff; not independently opened by the tracker editor | [CI run](https://github.com/hannahhxia/solovis-project/actions/runs/49188669616) | `961cc2f` | Approved by owner 2026-12-13 |
| M0-T05 shared contracts: positive/negative fixtures | `npx vitest run packages/shared` (`contracts.test.ts`), Ajv 8.20.0 strict per O03 and TypeBox `Value.Check` | E1 | 251 cases across 25 schemas (82 accepted, 169 rejected) after review corrections; both validators agree on every case | [m0-t05-shared-contracts.md](evidence/m0-t05-shared-contracts.md) | `5d784e4`, `74b7df5` | Approved by owner 2026-12-13 |
| M0-T05 schema structure and type inference | `structure.test.ts`, `types.test.ts`, `tsc -p packages/shared` | E1 | Every object node in every exported schema is strict; Ajv strict compile; plain JSON; inferred types equal the D14 shapes | [m0-t05-shared-contracts.md](evidence/m0-t05-shared-contracts.md) | `5d784e4`, `74b7df5` | Approved by owner 2026-12-13 |
| M0-T05 canonical integer, reason and query helpers | `helpers.test.ts` (fast-check properties) | E1 | 59 tests pass: exact safe-integer round trip; no rounding above 2^53−1; canonical spelling only; path builders reject non-identifiers | [m0-t05-shared-contracts.md](evidence/m0-t05-shared-contracts.md) | `5d784e4`, `74b7df5` | Approved by owner 2026-12-13 |
| M0-T05 source resolution without `dist` | `rm -rf packages/shared/dist`; shared tests; `npm run typecheck` | E1 | 669/669 pass; typecheck exit 0 | [m0-t05-shared-contracts.md](evidence/m0-t05-shared-contracts.md) | `5d784e4`, `74b7df5` | Approved by owner 2026-12-13 |
| M0-T05 full gate | `npm run verify` | E1 | exit 0; Vitest 8 files / 730 tests; ESLint 0 problems | [m0-t05-shared-contracts.md](evidence/m0-t05-shared-contracts.md) | `5d784e4`, `74b7df5` | Approved by owner 2026-12-13 |
| M0 independent review | Fresh-context review agent over the M0 batch | E1 | Recommended **corrections required**: F1–F2 Medium, F3–F7 Low, F8–F9 Info. F1–F7 corrected (F6 startup constant deferred to M1-T04); F8 contract additions approved by the owner with clarifications (working decision log, in Git history); F9 commit email still open. The gate audit then re-checked the corrections | Evidence reports for T01, T03, T04, T05 | `c112e8b`–`74b7df5` | F8 approved by owner; F9 open |
| M0-T02 strict install-script policy | `npm ci` in a throwaway copy, with and without the recorded denials | E1 | exit 0 with denials (SQLite 3.54.1 loads); exit 1 `ESTRICTALLOWSCRIPTS` without them | [m0-t02 report](evidence/m0-t02-runtime-and-dependencies.md) | `676b033` | Owner approved policy |
| M0-T05 owner clarifications (Unicode, timeout outcome) | `npx vitest run packages/shared` | E1 | 707/707; unpaired surrogates rejected; mutation timeout may be `unknown` | [m0-t05-shared-contracts.md](evidence/m0-t05-shared-contracts.md) | `8b0ef96` | Owner approved contract |
| M0 gate audit (AGENT_PROMPTS §4) | Independent agent at `2363fe2`, in a clone: `npm ci --offline`, `verify` (768 tests), `verify:negative` 7/7, `test:coverage`, probes, `npm audit` and signatures, action SHAs | E1 | **Recommends PASS, subject to owner approval.** Linux x64 and CI accepted by the gate wording as explicitly pending. Findings: (1) Medium, four oracle loader bypasses, since fixed and not re-audited; (2) Low, `dev`/`start` commands not implemented; (3) Low, stale records, since fixed | This index | `2363fe2` | Approved by owner 2026-12-13 |
| M0 correction rerun | Clean `npm ci --offline`; `npm run verify`; `npm run verify:negative`; real loopback GET with `npm run dev` and `npm start` after build | E1 | All exit 0 (temporary servers stopped after the GET): 8 test files / 781 tests, native SQLite 33/33, parser 25/25, real HTTP stack smoke 200/400, build, negative gate 7/7; scaffold commands each returned HTTP 200 on their documented ports. Added strict Ajv and TypeBox fixtures for untrimmed history reasons. | [M0-T04](evidence/m0-t04-quality-gates.md), [M0-T05](evidence/m0-t05-shared-contracts.md) | `0318aeb`, integrated `156e61a47b587b71884cb5ea4286648900d4e390` | Approved by owner 2026-12-13 |

The correction rerun used a clean clone of `87b7096` with the same patch as the integrated commit above. Linux x64 and CI were pending at the time; the CI run above has since closed both.

## M0 gate decision

**Approved by the owner on 2026-12-13:** M0-T01 to M0-T05 are Verified. The preceding recommendation was PASS WITH PERMITTED LIMITATIONS.

- **CI evidence:** [run 49188669616](https://github.com/hannahhxia/solovis-project/actions/runs/49188669616), passing at `961cc2f` on Linux x64.
- **Retained limitation:** automatic loading of `AGENTS.md` through `CLAUDE.md` in a fresh Claude Code session at the repository root is unverified. Fallback: every session and subagent is told to read `AGENTS.md` in full and confirm it.
- **Not independently reviewed:** the oracle loader fix (`03662d6`) and the corrections `0318aeb` and `156e61a`.
- **Carried forward:** `npm start` only previews the web scaffold and must later serve the built application.


## M1 — Domain and persistence (batch 1A)

Branch `m1-data-resolver`, from `main`. **The owner approved M1-T01, T02 and T04 on 2026-12-13.** Later tasks build on them on this branch; nothing from M1 is merged into `main` yet.

| Task / claim | Commands and method | Environment | Actual result | Artifact | Commit | Reviewer / decision |
|---|---|---|---|---|---|---|
| M1-T01 resolver and value rules | `npx vitest run apps/api/test/domain`, `tsc -p apps/api` | E1 | 52 tests pass: every type × plan grant × override path, boundaries, invalid stored values fail closed including a beaten grant; responses match the wire schema | `apps/api/src/domain/`, `apps/api/test/domain/` | `7fd241a`, `4a3c81d` | Independent review: accept; its test gaps since closed. Approved by owner 2026-12-13 |
| M1-T02 independent reference model | Separate agent, told not to open `apps/`; `npx vitest run tests/reference`; transitive oracle import check | E1 | 73 tests pass; configured actor list checked; shared imports are type-only; 100k-account manifest loads in about 0.1 s (author agent's measurement). A reviewer's differential run against the first version (4000 random worlds, 2000 edits) found no disagreement with the resolver and schema | [tests/reference/README.md](../tests/reference/README.md) | `d64e882`, `aa2ea29` | Independent review: accept, with follow-ups since fixed. Approved by owner 2026-12-13 |
| M1-T04 STRICT schema and connections | `npx vitest run apps/api/test/persistence` on real temporary files; built output opened and migrated a database | E1 | Tests on real temporary files: constraints including raw NUL, append-only triggers including REPLACE, increasing IDs, ID bound with rollback, engine check and PRAGMA read-back at open; 16 weakenings each caught. Old engines are simulated; none was run | `apps/api/src/persistence/`, `apps/api/test/persistence/` | `cd2b06c`, `07462e6` | Independent review: corrections required (embedded NUL; untested guarantees), since fixed and not re-reviewed. Approved by owner 2026-12-13 |
| M1 batch 1A integrated | `npm run verify`; `npm run verify:negative` | E1 | exit 0, 12 files / 992 tests; negative checks 7/7. Linux x64 not run for these commits | — | `aa2ea29` | — |

**Carried to later M1 tasks** (from the independent review):

- **M1-T05:** the manifest has no field for hot pairs or unaffected controls; choose a sidecar file or format version 2. The database accepts bad reference IDs, blank names, empty enum grants and duplicate enum options, so the generator must validate them.
- **M1-T06:** processes racing to create the same database file can get `SQLITE_BUSY` at open; initialization must not share the target while building it.
- **M1-T07:** the resolver trusts capability metadata and revoke shape; row mapping must reject bad types, malformed enum options and a revoke with a value.

## M1 — Domain and persistence (batch 1B)

Same branch. **The owner approved M1-T03 and T05 at `75106af` on 2026-12-13,** with the Linux CI run for that commit still not opened by the lead session. Both tasks were reviewed by a separate agent at `94da084`. It recommended accepting T03 and requiring corrections to T05. The corrections (`9733cc4`, `bbffefb`) were checked by replaying 11 deliberate faults, all caught, and were **not re-reviewed**.

| Task / claim | Commands and method | Environment | Actual result | Artifact | Commit | Reviewer / decision |
|---|---|---|---|---|---|---|
| M1-T03 resolver against the reference model | `npx vitest run tests/domain/resolver.property.test.ts`; fast-check seed 20261213, 300 runs per property; `FC_SEED`, `FC_PATH` and `-t` replay one | E1 | 3 properties pass: complete responses agree before and after edits, plan sharers included; inputs frozen. Six resolver faults caught across the author's checks. Valid data only: invalid-policy paths rest on the M1-T01 table tests. Isolation at the database query is left to M1-T07 | `tests/domain/resolver.property.test.ts` | `7662952`, `bbffefb` | Independent review: accept; replay and input-mutation findings since fixed |
| M1-T05 demo and acceptance seeds | `npx vitest run apps/api/test/persistence/seed.test.ts tests/domain/seed-model.test.ts` | E1 | Demo 3 plans / 9 capabilities / 40 accounts / 16 grants / 24 overrides; acceptance 5 / 50 / 100,000 / 125 / 20,000. Generator version 1, seed 20261213; manifest SHA-256 pinned (demo `8502b506…`, acceptance `93ba6248…`). Every table matches the manifest; revision 0, no history; the reference model agrees on the named cases, the first 40 accounts and a sample of overrides | `apps/api/src/persistence/seed/`, its tests | `94da084`, `9733cc4` | Independent review: corrections required; all addressed, not re-reviewed |
| M1 batch 1B integrated | `npm run verify`; `npm run verify:negative` | E1 | exit 0, 15 files / 1032 tests; negative checks 7/7. Linux x64 not run | — | `bbffefb` | — |

**Follow-up after a further review (`17d6d0f`, `75106af`, pushed).** Returned decisions are checked against reuse, enum option order against the explanation, identity text against both readers, and all six domain tables after a rejected seed or failed insert. The lead session read the diff, which it did not write, and on E1 reran `npm run verify` (exit 0, 15 files / 1045 tests) and `verify:negative` (7/7); four deliberate faults were each caught. The handoff also reports 1045 tests passing on Linux x64 with SQLite 3.54.1 and the HTTP smoke test in [run 49197018752](https://github.com/hannahhxia/solovis-project/actions/runs/49197018752); the lead session could not open that run, so it is not independently confirmed here. This supersedes the Linux and test-count entries above.

**Limitations:** nothing writes the manifest or fixtures to disk yet; M1-T06 (`db:init`) and the benchmark will. No benchmark has been run against these seeds.

## M1 — Domain and persistence (batch 1C) and gate

Same branch. Approved: see the M1 gate decision below. A separate agent reviewed both tasks and the gate at `7ef3fe9`, required corrections to each, and accepted both after re-checking `97ad44d` and `26a0a4d`. Gate items, invariants, seed identity and the query plan: [evidence/m1-gate.md](evidence/m1-gate.md).

| Task / claim | Commands and method | Environment | Actual result | Artifact | Commit | Reviewer / decision |
|---|---|---|---|---|---|---|
| M1-T06 safe initialization and startup check | `npx vitest run tests/init`; `npm run db:init -- --database <scratch path>` | E1 | Publishes by hard link without replacing; refuses existing files, sidecars and symlinks; failed seed or checkpoint publishes nothing; one of two concurrent processes wins; startup refuses missing, foreign or altered databases without migrating or seeding. 10 repeated runs, no failures. No listener calls the check yet | `apps/api/src/persistence/`, `apps/api/src/cli/`, `tests/init/` | `9ffabc7`, `26a0a4d` | Independent review: accept after corrections. Low leftovers: a refused WAL database gains `-wal`/`-shm` files; a killed run can leave `.init-*` or a manifest (documented in README) |
| M1-T07 evaluation query and mapping | `npx vitest run tests/domain/evaluation-query.test.ts` | E1 | Agrees with the reference model on every demo pair; unknown capability first; corrupt rows are errors, never denials; other connections' commits seen whole; one prepared statement, searches only | `apps/api/src/persistence/evaluation.ts` | `7ef3fe9`, `97ad44d` | Independent review: accept after corrections |
| M1 integrated at `26a0a4d` | `npm run verify`; `npm run verify:negative` | E1 | exit 0, 17 files / 1124 tests; negative checks 7/7. **Linux x64 not run since `75106af`** | — | `26a0a4d` | — |

**Follow-up after a further review (`1c07dd3`, `e883859`, local).** Publication no longer deletes a public manifest path and rechecks sidecars just before linking; startup also requires UTF-8 encoding and the pinned seed identity; evaluation rejects malformed stored UTF-8. The handoff reports that a separate reviewer accepted the final diff. The lead session read the diff, which it did not write, and on E1 reran `npm run verify` (exit 0, 17 files / 1134 tests), `verify:negative` (7/7), `tests/init` ten times and `db:init` for both profiles. Of 12 deliberate faults 11 were caught; the other removed the earlier sidecar recheck, which the later one covers. **Linux x64 still not run.** This supersedes the test count and commit in the batch 1C integrated row.

## M1 gate decision

**Approved by the owner on 2026-12-13:** M1-T06 and T07 are Verified and the M1 gate is passed, at `e883859`. The owner also authorized pushing `m1-data-resolver`, and merging it into `main` and pushing `main` once the owner confirms its Linux CI run is green.

- **Linux x64:** the owner confirmed a green CI run for `cc6915e` on 2026-12-13 (not opened by the lead session). `main` was then fast-forwarded to `cc6915e` and pushed.
- **Accepted limitations:** I4 is checked on seed state only; no HTTP or throughput evidence; a failed or killed `db:init` can leave the manifest or a `.init-*` directory; a refused WAL database can gain `-wal`/`-shm` files.

## M2 — Evaluation route and edit transaction (batch 2A)

Branch `m2-api-spike`, local only. **The owner approved M2-T01 and T02 as Verified on 2026-12-13, at `c0ba3f9`,** without a Linux x64 run of these commits and with the `bf4fee9` test not re-reviewed.

| Task / claim | Commands and method | Environment | Actual result | Artifact | Commit | Reviewer / decision |
|---|---|---|---|---|---|---|
| M2-T01 app, evaluation route, server entry | `npx vitest run apps/api/test/http tests/init/server.test.ts`; built server run by hand | E1 | Exact serialized bodies for boolean, integer (0 and the maximum) and enum across plan, default and override; 400, 404, 500 and 503 cases with `no-store`; protocol rejections; 10 s receive timeout; drain on SIGTERM. Built server answered over HTTP and exited 0. Serialization about 0.55 µs per response (300,000 iterations, a micro-measure, not throughput) | `apps/api/src/app.ts`, `main.ts`, `http/` | `c54a6b2`, `0c5ea2d`, `370e874`, `835bf76` | Independent review: corrections required at `c54a6b2` and `370e874`; accepted at `835bf76` |
| M2-T02 atomic edit transaction | `npx vitest run apps/api/test/services tests/domain/edit-model.test.ts` | E1 | Token and ID rules, refusals, a fault after each write and after commit with state read through another connection, unknown outcomes, and 40 random edit sequences (seed 20261213) agreeing with the reference model and I4 | `apps/api/src/services/management.ts`, `persistence/transaction.ts`, `writes.ts` | `727f99e`, `5f7fb50` | Independent review: corrections required at `c54a6b2`; accepted at `370e874` |
| Batch 2A integrated | `npm run verify`; `npm run verify:negative`; server and HTTP tests 8 times | E1 | exit 0, 21 files / 1223 tests; negative checks 7/7; no repeat failed. **Linux x64 not run** | — | `835bf76` | — |

**Follow-up after a further review (`1a8fa21`, `996b7f4`, `bf4fee9`, local).** Another author changed two behaviors: a connection whose transaction outcome cannot be established is retired and fences later reads and edits, as D16 requires (a lost acknowledgement after a successful commit keeps the connection); and an unsupported `Expect` ends the connection without running later requests on it. The model test now compares the whole ordered history. The lead session, which did not write these commits, read the diff and on E1 ran `npm run verify`, `verify:negative` (7/7) and 17 deliberate faults: 16 were caught, and one (requests arriving during shutdown refused with 503) was not, because a replaced test had been its only cover. The earlier independent reviewer accepted T02, found the same gap in T01 and no runtime defect. `bf4fee9` adds the test, which fails with that fault; it was **not re-reviewed**. Now 21 files / 1228 tests, and server and HTTP tests passed 8 repeated runs. This supersedes the test count and commit in the batch 2A integrated row. **Linux x64 still not run.**

| Task / claim | Commands and method | Environment | Actual result | Artifact | Commit | Reviewer / decision |
|---|---|---|---|---|---|---|
| M2-T03 plan grant and override edit routes | `npx vitest run apps/api/test/http tests/init/server.test.ts`; faults injected into a copy | E1 | Raw non-canonical number tokens, mixed branches, unknown and prototype keys, invalid UTF-8, wrong type and oversize refused with policy and history unchanged; 201/200/409 bodies; lost acknowledgement and post-commit failures report `unknown`; real server accepted an edit and evaluated it. 13 deliberate faults caught, after two tests were strengthened and three added | `apps/api/src/http/body.ts`, `mutation.ts` | `0d549ce`, `6cdcf57` and the commit after it | Separate independent reviewer: corrections required (tests) at `0d549ce`; accepted at `6cdcf57`. Its two non-blocking leftovers are fixed in the following commit, not re-reviewed |

Protocol rejections of a PUT that never reach the handler (unreadable URL, stalled or badly framed body) carry no `details.outcome`. Nothing commits on those paths and a client treats a missing outcome as unknown; assigned to M3-T03.

**Limitations (batch 2A as first recorded):** no edit route existed yet, so no HTTP evidence for edits; no load or throughput measurement; process-kill recovery, cross-process contention and a real I/O error at commit are untested (M5-T01); Host/Origin checks are M3-T05.

### M2-T03 to T06 follow-on

Built under the M2 verification-order exception; Verified at the M2 gate below.

| Task / claim | Command | Env | Actual result | Artifact | Commit | Review |
|---|---|---|---|---|---|---|
| M2-T04 trace checker prototype | `npx vitest run tests/checker`; `node tests/checker/live-capture.ts`; faults injected into a copy | E1 | Overlapping live traces pass; stale, future, regression and mixed-explanation counterexamples rejected; 9 of 9 deliberate faults caught | `benchmarks/checker/`, `tests/checker/` | `596cac3` | Written by a separate agent; lead review |
| M2-T05 HTTP feasibility and SQLite probes | `node benchmarks/load/run.ts --edits on`/`off`; `benchmarks/feasibility/sqlite.ts` | E1, battery | Historical measurements retained. Set 1 is exploratory and set 2 reads-only run 5 exceeded the generator bound | [m2-feasibility.md](evidence/m2-feasibility.md) | `365e35a`, `a9cee15` | Independent review: figures accepted, corrections required to reporting and evidence; corrected |
| M2-T06 gate decision | none | — | Historical go proposal superseded by follow-up review. The revised D7 amendment awaits the owner | [m2-gate.md](evidence/m2-gate.md) | `f6e1ff1` and the commit after it | Same reviewer: corrections required (documents) at `f6e1ff1`; corrected, not re-reviewed. It accepted T04 and the T03 leftovers, and the corrections to T05 apart from one wrong probe claim, since fixed |
| M2-T04–T06 review follow-up | `npm run verify`; live checker; sequential repeats, 60-second rehearsal and SQLite probes | macOS ARM64, reference Mac on battery | 1,324 tests passed; live checker validated 497 exchanges with zero unchecked; 6/6 corrected short runs passed; rehearsal met candidate coverage floors; SQLite probe passed | [Corrected repeat](evidence/m2-feasibility.md#corrected-repeat-and-coverage-rehearsal) | `bd86b7c` and the commit after it | Follow-up written by a second assistant. Lead review: figures recomputed from raw traces and matched; code identical to the commit; five untested safeguards given tests (not independently reviewed); gate record's criteria comparison restored. M2 and D7 approved by the owner |

## M2 gate decision

**Approved by the owner on 2026-12-13, at `c151497`:** M2-T03 to T06 are Verified, the M2 gate is passed, and the D7 amendment is adopted. The M2 verification-order exception has ended.

- **No Linux x64 run:** nothing from M2 has been pushed, so CI has not run on it. No push or merge was authorized with this approval.
- **Accepted limitations:** 15 s feasibility runs and one 60 s rehearsal, on battery, on one macOS machine; client keep-alive neither set nor verified; reads rarely saw both sides of one edit; the checker is a prototype for one serialized writer. Carried items are listed in [m2-gate.md](evidence/m2-gate.md).

## M3 — Management API (T01 to T03)

Verified below. Branch `m3-complete-api`, local only, so no Linux x64 run.

| Task / claim | Command | Env | Actual result | Artifact | Commit | Review |
|---|---|---|---|---|---|---|
| M3-T01 catalog, detail and account search reads | `npm run verify`; faults injected into a copy; account queries timed on the acceptance profile | E1 | Passed. Last page of 100,000 accounts about 2 ms; widest name prefix (12,707 matches) deep page about 7 ms; equal-name ordering fault initially survived, then given a test | `apps/api/test/http/reads.test.ts` | `cb6caa6` to `5a67966` | Independent agent: corrections required (search never tested past its first page); corrected, not re-reviewed |
| M3-T02 history read | same | E1 | Passed; both query forms use an index without sorting | `apps/api/test/http/history.test.ts` | `e6cd449`, `8e3c808` | Independent agent: accept |
| M3-T03 remove routes and mutation errors | same; `npm run verify:negative` | E1 | 1472 tests passed, 7 of 7 negative checks. Refused edits that never reach a handler now report `not_committed` (closes the item carried from M2); bytes of unknown method claim nothing | `apps/api/test/http/remove.test.ts`, `edit-refusals.test.ts` | `ea7f752` to `c6bf94a` | Independent agent: accept |

**Known limitations, left as found by the review:**

- History serves a stored row whose time is not a real date, whose subject does not exist, or an update with identical values. Only a direct database write can create one.
- A request body with a repeated key keeps the last value, as standard JSON parsing does.
- Account reads run synchronously on the server's one thread, about 7 ms at worst in the timings above. Not measured under concurrent load.
- Not checked: the built server process, logging output, Linux.

### M3-T01 to T03 decision

**Approved by the owner on 2026-12-14:** M3-T01, T02 and T03 are Verified, on the condition that the checks passed when run again. At `d21418b`, `npm run verify` passed (1472 tests in 30 files) and `npm run verify:negative` passed 7 of 7. The known limitations above are accepted. No push or merge was authorized.

### M3-T04 lifecycle, health and diagnostics

Verified below.

| Task / claim | Command | Env | Actual result | Artifact | Commit | Review |
|---|---|---|---|---|---|---|
| M3-T04 health, quarantine, safe logs, shutdown deadline | `npm run verify`; `npm run verify:negative`; `node tests/checker/live-capture.ts`; built server start, edit, SIGTERM; faults injected into a copy | E1 | 1512 tests passed, 7 of 7 negative checks, live trace passed, built server exited 0; 15 of 15 faults caught before review | `apps/api/test/http/{health,logging}.test.ts`, `apps/api/test/persistence/quarantine.test.ts`, `apps/api/test/lifecycle.test.ts` | `6a7a508`, `7ca43ab` | Independent agent: no production defect found; corrections required to tests (four faults went unnoticed). Corrected and shown caught, not re-reviewed |

**Limitations:**

- A disk-full or I/O failure at COMMIT retires the connection until restart and reports `unknown`.
- A shutdown signal with a partly received request ends with exit 1 after 10 s, without an explicit database close.
- Damage was injected into the file before it was opened. Not checked: real disk-full or I/O faults, damage appearing under a running process, a replaced database file, load, Linux.

### M3-T04 decision

**Approved by the owner on 2026-12-14, at `e662cbe`:** M3-T04 is Verified and its limitations above are accepted. No push or merge was authorized.

### M3-T05 local transport and browser safeguards

Verified at the M3 gate below.

| Task / claim | Command | Env | Actual result | Artifact | Commit | Review |
|---|---|---|---|---|---|---|
| M3-T05 exact Host and Origin, cross-site refusal, security headers | `npm run verify`; `npm run verify:negative`; `node tests/checker/live-capture.ts`; faults injected into a copy | E1 | 1558 tests passed, 7 of 7 negative checks, live trace passed; 18 of 18 faults caught before review | `apps/api/test/http/security.test.ts`, `tests/init/server.test.ts` | `0e3ee25`, `82bf260` | Independent agent: no way found for a web page to read or change policy; corrections required (no test noticed a wider bind). Corrected with two smaller test gaps and shown caught, not re-reviewed |

**Limitations:**

- An unreadable URL (400) or an unsupported `Expect` (417) is answered before the Host and Origin check. Neither reads or changes anything.
- Not checked: a real browser, the real Vite proxy, the built UI under the content security policy (all M4).
- These checks do not identify anyone: any program on the same machine can call the API.

### M3 milestone review and corrections

A second assistant reviewed all of M3 from `ca9907f`; its report reached the lead through the owner. The lead then checked its three commits.

| Task / claim | Command | Env | Actual result | Artifact | Commit | Review |
|---|---|---|---|---|---|---|
| History refuses unsafe stored IDs and unconfigured actors; management reads are logged; OpenAPI cut recorded | `npm run verify`; `npm run verify:negative` | E1 | As reported by the reviewer: 1562 tests and 7 of 7 negative checks. Reviewer recommends accepting the corrected work | `apps/api/test/http/{history,logging}.test.ts` | `992ed1f`, `8fe6a57`, `b9a4614` | Second assistant wrote these |
| Cross-check of those commits | the same, `node tests/checker/live-capture.ts`, faults injected into a copy | E1 | Code matches the design. Two test gaps found and closed: the server's actor list, and logging of six of the seven reads. 1569 tests; 11 of 11 faults caught | `tests/init/server.test.ts`, `apps/api/test/http/logging.test.ts` | `ff5a137` | Lead; the added tests were not independently reviewed |

M3-T02 and M3-T04 changed after they were marked Verified; passing the gate accepts them as they now are.

**Limitation:** a stored actor outside the configured list now fails the history page that holds it. History cannot be edited, so removing or renaming a configured actor would need a plan for older entries.

## M3 gate

**Approved by the owner on 2026-12-14, at `5f2c564`:** M3-T05 is Verified, the cut of M3-T06 is confirmed and the M3 gate is passed. M3-T02 and T04 are accepted as changed after their earlier approval. The limitations recorded above are accepted. No push or merge was authorized.

| Criterion (TASKS.md) | Evidence |
|---|---|
| Complete D14 routes | All are registered and tested; a run of the built server answered every read, a grant edit, a stale edit (409), a removal and a foreign origin (403) |
| Contract, validation, `no-store` | Shared-schema checks on success and error bodies; strict bodies and queries |
| Concurrency and failure | Stale and repeated edits, injected rollback, lost acknowledgement, held write lock, damaged pages. Independent processes under load are M5-T01 |
| Security | M3-T05 above |
| Diagnostics and recovery classification | M3-T04 above; edit errors say `not_committed` or `unknown` |
| Settings | WAL, `synchronous=FULL`, foreign keys and recursive triggers on, busy timeout 25 ms, autocheckpoint 1000, `fullfsync` off (unchanged); body 16 KiB, receive 10 s, keep-alive 5 s, shutdown 10 s |
| Error cases | 400 `validation_failed`; 403 `forbidden`; 404 unknown plan, account, capability or route; 408; 409 `already_exists`, `revision_conflict`; 413; 415; 431; 500 `internal_error`; 503 `storage_unavailable` |
| OpenAPI disposition (M3-T06) | Cut with owner approval. Shared schemas and response tests retained (cut list item 4) |

Open: M3 has not been pushed, so it has no Linux x64 run.

## M4 — Admin UI

### M4-T01 shell and same-origin delivery

Verified by the owner, decision below.

| Task / claim | Command | Env | Actual result | Artifact | Commit | Review |
|---|---|---|---|---|---|---|
| Routes, navigation, simulated identity picker; dev proxy passes the API's local safeguards and Vite refuses a foreign Host | `npm run verify` | E1 | 1603 tests passed | `apps/web/test/shell.test.tsx`, `tests/web/dev-proxy.test.ts` | `300ff18` and the commit adding this | Not yet reviewed |
| Built UI served by the API; unknown API addresses stay 404; nothing outside the build is served | same | E1 | Passed | `apps/api/test/http/pages.test.ts` | the commit adding this | Not yet reviewed |
| Built UI in Chromium under the security policy: no refusals on `127.0.0.1` or `localhost`, direct links, back and forward, keyboard, focus | `npm run test:browser` | E1 | 5 passed | `tests/browser/shell.spec.ts` | same | Not yet reviewed |

Added with the owner's approval: `@fastify/static` 11.0.0, `@playwright/test` 1.66.0, `@testing-library/react` 16.3.3, `@testing-library/dom` 10.4.2, `jsdom` 31.3.0 and Playwright's Chromium. `npm audit` reported 0 vulnerabilities.

Not covered: browsers other than Chromium; browser tests are not part of `npm run verify` or CI, and have not run on Linux.

### M4-T02 typed fetch and edit recovery

Verified by the owner, decision below.

| Task / claim | Command | Env | Actual result | Artifact | Commit | Review |
|---|---|---|---|---|---|---|
| Only a complete matching success is saved; anything unconfirmed is unknown; edits are never resent; drafts and their revision token survive failure; late and failed reads do not replace wanted data | `npm run verify` | E1 | 1659 tests passed, with a faked server and a simulated page | `apps/web/test/{client,entry-editor,use-read}.test.{ts,tsx}` | the commit adding this | Not yet reviewed |

Frozen for the page tasks: `EntryEditor` (capability, target, entry, `version` from `useRead`, `refresh`), `useRead`, `usePolicyChanges`, the save phases in `use-entry-editor.ts` and `HistoryPanelProps`. No page mounts the editor yet, so its behaviour in a real browser against the real API is M4-T07.

### M4-T01 and T02 independent review

| Task / claim | Command | Env | Actual result | Artifact | Commit | Review |
|---|---|---|---|---|---|---|
| Review of `7bcfc55..db15975` | code reading, reproductions against the built server, 45 injected faults | E1 | Accept after fixes. One critical defect (a creation, answered 201, was reported as unknown), two high, two medium-low and three low. T01 acceptable with notes | none saved | `db15975` | Independent agent |
| Fixes | `npm run verify`, `verify:negative`, `test:browser`; the reviewer's faults and new ones re-injected | E1 | 1687 tests, 7 of 7, 5 browser tests. Faults still unnoticed are each behind a second safeguard (aborted or other-address data, start, cancel, change and field locking while saving) | `tests/web/client-api.test.ts` and the web tests | `2850588` | Re-checked, next row |
| Re-check of `db15975..934cb52` | reproductions and 47 faults | E1 | Accept after fixes: the critical defect fixed; one earlier finding partly fixed, two new defects in the held entry, two minor | none saved | `934cb52` | Independent agent |
| Re-check fixes | `npm run verify`, `test:browser`; 7 faults in the fixes | E1 | 1691 tests, 5 browser tests, 7 of 7 caught | web tests | `66d7205` | Lead; not independently re-checked |

**Limitation, for M4-T03 and T04:** leaving a row or reloading the browser while a save is in flight loses its outcome, with no warning. A committed change still appears in history.

### M4-T01 and T02 decision

**Approved by the owner on 2026-12-14, at `9c5442a`:** M4-T01 and M4-T02 are Verified, with the limitations above accepted, including that the last fixes were not independently re-checked. No push or merge was authorized.

### M4-T03 to T05 plan, account and check pages

Verified by the owner, decision below.

| Task / claim | Command | Env | Actual result | Artifact | Commit | Review |
|---|---|---|---|---|---|---|
| T03: every capability shown with its grant or absence, zero included; add, change and remove through the shared editor | `npm run verify`; `npm run test:browser` | E1 | 1713 tests and 9 browser tests passed | `apps/web/test/pages.test.tsx`, `tests/browser/pages.spec.ts` | the commit adding this | Not yet reviewed |
| T04: search waits 250 ms and drops late answers, pages both ways; overrides grant, revoke and removal, told apart from a plan that does not grant | same | E1 | Passed | same | same | Not yet reviewed |
| T05: the server's answer shown in full; cleared on a new selection, marked out of date after a policy change; late and mismatched answers ignored | same | E1 | Passed | same | same | Not yet reviewed |

Not covered: history on these pages (M4-T06); recovery from a lost response in a real browser (M4-T07); catalogs or plan lists large enough to need paging.

### M4-T03 to T05 independent review

| Task / claim | Command | Env | Actual result | Artifact | Commit | Review |
|---|---|---|---|---|---|---|
| Review of `5daf5c8` | code reading, a real browser, injected faults | E1 | Accept after fixes, each task: a stale plan grant on the account page, focus lost and announcements unreliable on the check page and search, no retry for one failed read, an old value on a page opened mid-save; several safeguards untested | none saved | `5daf5c8` | Independent agent |
| Fixes | `npm run verify`, `verify:negative`, `test:browser`; 17 faults in the fixes | E1 | 1731 tests, 7 of 7, 9 browser tests, 17 of 17 caught after adding tests for three that first survived | `apps/web/test/pages.test.tsx` | `c77f600` | Re-checked, next row |
| Re-check of `c77f600` | real browser, injected faults, 130 web tests | E1 | Accept, all three tasks; two test gaps on the account page | none saved | `30ed3a6` | Independent agent |
| Those two gaps closed | `npm run verify`, `test:browser`; 3 faults | E1 | 1733 tests, 9 browser tests, 3 of 3 caught | same | `18ed409` | Lead |

**Limitation:** a conflict or unknown result from a save whose page was left is still never shown; the page reads the server again, and history has any committed change. Announcements were checked by the test tools, not with a screen reader.

### M4-T03 to T05 decision

**Approved by the owner on 2026-12-14, at `60502a0`:** M4-T03, T04 and T05 are Verified, with the limitations above accepted. No push or merge was authorized.

### M4-T06 history panel

Verified by the owner, decision below.

| Task / claim | Command | Env | Actual result | Artifact | Commit | Review |
|---|---|---|---|---|---|---|
| Newest first on plan and account pages; before and after, UTC time, simulated actor and reason as text; older pages by cursor; read again after a confirmed change | `npm run verify`; `npm run test:browser` | E1 | 1747 tests and 9 browser tests passed; a markup reason stayed text in Chromium under the policy | `apps/web/test/history.test.tsx`, `tests/browser/pages.spec.ts` | the commit adding this | Not yet reviewed |

### M4-T06 independent review

| Task / claim | Command | Env | Actual result | Artifact | Commit | Review |
|---|---|---|---|---|---|---|
| Review of `7a883bd` | real API in Chromium with 20, 21 and 45 changes; injected faults | E1 | Accept after fixes: no wrong history; a refresh that could give no sign, a reason able to imitate entries, a late answer able to throw, two weak tests, no browser paging | none saved | `7a883bd` | Independent agent |
| Fixes | `npm run verify`, `test:browser`; 7 faults in the fixes | E1 | 1750 tests, 10 browser tests including paging 23 changes, 7 of 7 caught | history tests, `tests/browser/pages.spec.ts` | `d86ec75` | Lead; not independently re-checked |

### M4-T06 decision

**Approved by the owner on 2026-12-14, at `def8f70`:** M4-T06 is Verified, including that the review fixes were not independently re-checked. No push or merge was authorized.

### M4-T07 integrated workflows and recovery

Verified by the owner at the M4 gate.

| Task / claim | Command | Env | Actual result | Artifact | Commit | Review |
|---|---|---|---|---|---|---|
| Built app and real API: the three R7 flows, two-client conflict, lost and missing answers with nothing re-sent, saved but not refreshed, late and out-of-date checks, keyboard use, no policy or script errors | `npm run test:e2e` | E1 | 18 passed; later found flaky, see below | `tests/browser/`; traces and screenshots under ignored `test-results/` | `59b78df` | Next section |

Limits: Chromium on the owner's Mac only; not in CI (M5-T07). The tests share one
database per run, so `--repeat-each` is not supported.

### M4-T07 independent verification

| Task / claim | Command | Env | Actual result | Artifact | Commit | Review |
|---|---|---|---|---|---|---|
| Verification of `59b78df` | 40 repeats of one test, injected faults, screenshots, teardown | E1 | Accept after fixes: the late-check test failed 5 of 40; several tests passed with the behaviour they name broken; teardown safe; no app defect seen | none saved | `59b78df` | Independent agent |
| Fixes | `npm run test:e2e` five runs; late-check test 40 repeats; 9 faults | E1 | 18 passed each run, 40 of 40, 9 of 9 faults caught | `tests/browser/` | the commit adding this | Lead |

| Re-check of `5c7120c` | full suite; two tests repeated 220 times between them; 9 faults | E1 | Accept: all findings but the fail-safe one closed, no new flakiness or false pass | none saved | `5c7120c` | Independent agent |

### M4 fixes after the gate request

A second assistant reviewed M4 at the owner's request and committed four fixes,
`0e31beb`. They change code of tasks already Verified (M4-T02 and the editor
pages built on it), so approving the gate also accepts these changes.

| Task / claim | Command | Env | Actual result | Artifact | Commit | Review |
|---|---|---|---|---|---|---|
| "Saved" only for an answer matching the edit; redirects refused; conflict review uses the refreshed entry; focus returns after a failed recovery | as reported: `verify`, `test:e2e`, five Chromium probes | E1 | 1753 and 18 passed; negative suite not run; probes not saved | web tests | `0e31beb` | Next rows |
| Check of `0e31beb` by the lead, who did not write it | diff; `verify`, `test:e2e`, `verify:negative`; 429 real saves over nine capabilities; 12 faults | E1 | No defect in the fixes; 1753, 18, 7 of 7; no real save read as unknown; 7 faults unnoticed by any test | none saved | `0e31beb` | Lead |
| Tests for those checks | `npm run verify`; same faults | E1 | 11 of 12 caught; the effect comparison is also covered by the value comparison | `apps/web/test/client.test.ts` | `2833bbd` | Lead |

## M4 gate

**Approved by the owner on 2026-12-14, at `67c3182`:** M4-T07 is Verified and
the M4 gate is passed, including the changes in `0e31beb` to tasks verified
earlier, with the limits below accepted. No push or merge was authorized.

Checks at `2833bbd`: `npm run verify` 1763 tests,
`verify:negative` 7 of 7, `test:e2e` 18 passed. The built server, started as
`npm start` does, answered `/` and a direct page link with the UI, the plan list
as JSON and an unknown API address with 404, and stopped cleanly.

| Criterion (TASKS.md) | Evidence |
|---|---|
| Built UI served from the same origin | M4-T01; browser tests run against the built app |
| Required workflows and conflict recovery in Playwright | `tests/browser/`: plan grants, account grant, revoke and removal, check explanation, two-client conflict |
| Typed client; plan, account, history and check views; explanation | M4-T02 to T06 |
| Required R7 workflow unusable | Not seen in tests or reviews |
| Drafts lost on failure; false save success; blind retry | Not seen; covered by the recovery tests and injected faults. Drafts are not kept through navigation, by design |
| Stale results shown as current | Not seen; late and out-of-date results are tested. Changes made elsewhere show only on refresh or re-check |
| UI or browser scope cuts | None |

Limits: Chromium on macOS arm64 only; not in CI and not pushed, so no Linux x64
run of M3 or M4; no screen-reader trial; a conflict or unknown result from a
save whose page was left is never shown; a hung plan read can delay an account
row's refresh by up to 5 s; after an unknown outcome, the server value in that
notice is from its own read and is not updated by later page reads (saving
against it is refused as a conflict).

## M5-T01 to T05 controlled tests, workload, checkers and report

Commits `90ec296` to `e240e53` on `m4-admin-ui`, not pushed. The two checkers
(T03, T04) were built by an agent separate from the lead; the workload, tests and
report by the lead, who also added the checker's commit-time and planned-identity
comparisons.

| Task | What it delivers | Evidence |
|---|---|---|
| T01 | Competing writers and faults across separate server processes | `npm run test:concurrency` (`tests/concurrency`, `tests/failure`), 18 passed |
| T02 | Open-loop reads with one serial writer, full capture | `benchmarks/load`, `tests/load` |
| T03, T04 | Every edit, history record, row and read checked against the reference model | `benchmarks/checker`, `tests/checker` |
| T05 | `npm run benchmark`, report and exit codes; live tampering tests | `benchmarks/report`, `benchmarks/run.ts`, `tests/load` |

Checks at `e240e53` (E1, macOS arm64): `npm run verify` 2027 tests,
`verify:negative` 7 of 7, a `--correctness-only` run (exit 0). `test:e2e` was not
re-run: no application code changed. A 15 s probe at 2,050 a second met the
targets with send lateness p99 2.1 ms; it is **not** the acceptance run.

## M5-T01 to T05 independent review

One reviewer, over `90ec296..de61f86` and again over the fixes to `c2ed19a`. It
found no way for a wrong run to exit 0. It did find that the report could say
there was no wrong answer beside hundreds of checker findings, that the
documented correctness-only command exited 3, untested coverage rules, a
concurrency test that passed with its guarantee broken, and smaller gaps. All
were fixed. Its verdicts on `c2ed19a`: T01, T03, T04 accept; T02 accept after the
idle-timeout fix; T05 accept after the slow-run overlap rule and build directory
were settled. Those fixes (`a164a48`), the `--correctness-only` option
(`e240e53`) and a test race fixed in `b1a1142` (M3-T04) were **not re-reviewed**.

Limits: no Linux x64 run; the checker assumes one serialized writer and treats an
unknown edit outcome as invalid evidence; it does not judge the 2 s deadline,
coverage minima or catalog tables (the report judges the first two); the load
client is `node:http`, not the `fetch` that O23 names (see the working decision log, in Git history: `git show 0c49701^:docs/DECISION_LOG.md`).

## M5-T01 to T05 decision

**Approved by the owner on 2026-12-14, at `f68d6bc`:** M5-T01 to T05 are
Verified, with the limits, the unreviewed last fixes and the two readings above
(load client; where the coverage minima apply) accepted. No push or merge was
authorized.

## M5 second review and fixes

After the approval, another assistant reviewed the work and changed it, on top of
`82a50c7`: the report now rebuilds the planned arrivals and compares responses
with the server's own counts; equal timestamps keep their real order; no edit is
sent in the drain; history reads are bounded; unexpected failures invalidate a
run; only a live run can claim R2; and the competing-writer tests check the value
committed. The lead read the diff before running it and found:

- with one edit never sent, a stale answer disappeared from the findings, so the
  report could say there was no wrong answer (run still invalid). Fixed;
- a re-check (`--judge`) would have overwritten the original report with one that
  claims nothing. It now writes `recheck.*`;
- 16 of 18 planted faults in the new safeguards went unnoticed by the tests.
  Tests were added for them.

Checks (E1): `npm run verify` 2048 tests, `verify:negative` 7 of 7 and a
`--correctness-only` run (exit 0) before the lead's own tests were added. The
lead's fixes and tests were not independently reviewed. The changes touch tasks
already Verified. A wording change to O23 in `TECHNICAL_DESIGN.md` was left for
the owner to decide.

**Accepted by the owner on 2026-12-14:** these changes to M5-T01 to T05, at
`1e2d120`, and the O23 wording. No push or merge was authorized.

## M5-T06 official run

**14 December 2026, commit `69bbbea`, clean tree, fresh build, first official
attempt.** MacBookPro18,1, 10 CPUs, 16 GiB, macOS 14.4.1, Node 26.15.0, on AC
power. `npm run benchmark` exited 0: "meets R2 on this machine and workload".

| Measure | Result | Required |
|---|---|---|
| Achieved evaluations a second | 2,049.95 | at least 2,000 |
| From dispatch p50 / p95 / p99 (ms) | 0.60 / 1.05 / 2.27 | 5 / 10 / 20 |
| From due time p50 / p95 / p99 (ms) | 1.49 / 2.42 / 3.56 | 5 / 10 / 20 |
| Measured reads, all correct | 123,000 of 123,000 | all |
| Edits, all correct | 60 of 60 | all |

Copies of the reports are in `docs/evidence/m5-t06/`, with SHA-256 sums of the raw
files, which stay under the ignored `var/benchmark/2026-12-14T20-43-12.368Z-edits/`.

**Audit.** A separate agent recounted the run from the raw files with its own
script and its own resolver, over all 143,500 reads: the same figures, no
missing or duplicate arrival, no stale or future read, no wrong decision, and
final history and state as intended. `--judge` agreed. Verdict: accept after
fixes to the checkpoint evidence and to what is said about it.

Limits of the run:

- **No automatic checkpoint ran during it.** The WAL grew from 0 to 1,170,112
  bytes (284 frames), below the 1,000 at which one runs, so these latencies carry
  no checkpoint cost.
- Edits rewrite two entries. Override edits were never read from both sides while
  in flight (plan edits: 2 of 30); the controlled process tests show that case.
- The judge records database settings and power but does not gate on them.
- The server's event-loop maximum (98.66 ms) and warm-up reads of up to 62 ms
  fall outside the measured window.

## M5-T06 checkpoint measurement

**First measurement (`69bbbea`), superseded as a cost of large checkpoints.** Its
edits all rewrote one row, so 240 and 1,200 edits left only about 13 and 41
distinct pages to write; its 1.2 and 1.9 ms medians are for those. The audit
found this. `eea0ca5` adds edits spread over many accounts and reports distinct
pages.

**Measurement to use: 14 December 2026, at `b42236f`, clean tree, AC power.** Five
trials of each, with controls; all 40 completed with no failed read or partial
checkpoint. Server and official benchmark code are unchanged since `69bbbea`.
Copies: `docs/evidence/m5-t06/checkpoint-report.{md,json}`.

| Edits accumulated | Distinct pages (median) | Checkpoint p50 / max (ms) | Reads near it p99 (control) |
|---|---|---|---|
| 240 to one row | 16 | 1.25 / 1.52 | 2.54 (3.62) |
| 1,200 to one row | 42 | 2.03 / 2.83 | 3.77 (2.68) |
| 240 spread | 230 | 3.73 / 4.11 | 4.88 (3.86) |
| 1,200 spread | 325 | 5.30 / 5.58 | 7.12 (2.83) |

The pause grows with the pages written, to 5.6 ms in the largest case, and reads
due around that case were slower than its controls (p99 7.12 against 2.83 ms),
within the 20 ms target. Smaller differences are within the spread of single
trials. Not measured: the extra wait of the edit that triggers an automatic
checkpoint, a power-safe `fullfsync` checkpoint, or more than 423 pages (the
largest checkpoint trial). Spread trials vary widely: 168 to 289 pages for 240
edits and 232 to 423 for 1,200.

## M5-T06 decision

**Approved by the owner on 2026-12-14, at `c31c319`:** M5-T06 is Verified, with
the limits above accepted. No push or merge was authorized.

## M5-T07 final gates and requirement index

At `e6b9004` (E1, macOS arm64): `npm run verify` now runs README line,
formatting, types, lint (including the oracle import rules), 2,049 tests, probes,
build and 18 Chromium tests. `verify:negative` has 8 cases: the clean tree
passes, and 7 deliberate violations (README line, formatting, types, lint, oracle
import, unit test, browser test) each fail at their step; probes and build have
no case of their own.

After the T07 review: lint now refuses skipped, focused or expected-to-fail
browser tests, which Playwright would otherwise let pass, and a full-disk test
covers the case where SQLite has already ended the transaction.

**CI, Linux x64 (`ubuntu-24.04`):**
[run 49393468200](https://github.com/hannahhxia/solovis-project/actions/runs/49393468200)
passed, **as reported by the owner** on 2026-12-14; the lead could not open it
(private repository, not signed in). The branch `m4-admin-ui` was pushed once, at
`f5adec1`, with the owner's authorization. This is the first Linux run of M3 to M5
work; `main` is unchanged.

A second push at `37b72e7`, with the review's fixes, passed in
[run 49400043214](https://github.com/hannahhxia/solovis-project/actions/runs/49400043214),
again **as reported by the owner** and not opened by the lead. This is the run
that covers the gates as they now are.

Coverage (`npm run test:coverage`, at `e6b9004`): 95.0% of statements, 91.9% of
branches, with no percentage gate. `main.ts`, `metrics.ts` and `cli/db-init.ts`
show 0% because they are exercised only as separate processes, which the tool
does not instrument. Uncovered write-path branches then included the full-disk
case (now tested); a wrong edit shape the schema rejects first and a removal with
no entry, which a request cannot reach; and, still open, the
`storage_unavailable` answer of the edit routes' last-resort error handler.

Results: every test named here passes in `npm run verify` or `test:e2e` at the
T07 commit; benchmark rows are from `69bbbea`.

| Requirement | Runnable evidence or artifact |
|---|---|
| R1 plan grants and overrides, isolation | `apps/api/test/domain/resolver.test.ts`, `tests/domain/resolver.property.test.ts`, `apps/api/test/http/evaluation.test.ts`, `mutation.test.ts` ("without touching anyone else"), `tests/domain/evaluation-query.test.ts` |
| R2 performance while editing | `npm run benchmark`; `docs/evidence/m5-t06/` (M5-T06) |
| R2 every decision and explanation checked | `benchmarks/checker/`, `tests/checker/`; the M5-T06 run and its audit |
| R4 typed values | resolver and evaluation tests for boolean, integer and enum; `tests/browser/pages.spec.ts` (integer), `recovery.spec.ts` (boolean and enum) |
| R5 explainable evaluation | `apps/api/test/http/evaluation.test.ts`, `packages/shared/test/` |
| R6 safe edits, visibility, no partial writes | `apps/api/test/http/mutation.test.ts`, `remove.test.ts`, `edit-refusals.test.ts`, `history.test.ts`, `tests/concurrency/`, `tests/failure/` |
| R7 admin interface | `npm run test:e2e` (`tests/browser/`), `apps/web/test/`, `tests/web/` |
| Q1 tests and runnable claims | this table; `npm run test:coverage`, `test:concurrency`, `benchmark` |
| Q2 enforced quality | `npm run verify`, `verify:negative`, `.github/workflows/ci.yml` |
| R3.4 first README line | `npm run check:readme`, `tests/tooling/readme-first-line.test.ts` |
| R3.1 to R3.3, R3.5 to R3.7 | `README.md`, `DECISIONS.md`, Git history, time below; **open:** sending the repository link (M8) |
| Q1.1 what the tests cover and why | Files above, their header comments and README “What the tests cover, and why” |
| Q2.2 another person can run and release | README “Run it” and “Releasing”; clean-checkout records (M6-T03, M8-T01 below) |
| Q2.3 definition of done | `TASKS.md` section 11 and README “Releasing”; **open:** the final release (M8) |
| S3.1 two instances agree (added 14 December 2026) | `npm run test:s3`; [report](evidence/m7-t01/report.json), see M7-T01 below |
| S1, S2 | Not done; no claim |
| B1 | Private server defined in `infra/`; [record](evidence/m7-t05/deployment.md), see M7-T05 below |

The selected design guarantees that `TASKS.md` asks this index to keep (test
paths without a prefix are under `apps/api/test/`):

| Design claim | Test names or artifacts | Open |
|---|---|---|
| D1 to D4: redundant override, default deny, removal inherits, zero, exact enum, unknown ID is not a denial | `domain/resolver.test.ts` ("keeps a redundant override as the source", "inherits the plan, or denies by default", boundaries, invalid values), `tests/domain/resolver.property.test.ts`, `http/evaluation.test.ts`, `tests/checker/` | |
| D5/D13 I1 to I4: constraints, IDs not reused, seed revision zero, no-op and token rules, absent entries, immutable history | `persistence/schema.test.ts`, `services/management.test.ts`, `tests/domain/edit-model.test.ts`, `http/mutation.test.ts`, `remove.test.ts`, `tests/concurrency/processes.test.ts`, `tests/checker/history.test.ts` | |
| D6/D10 I5/I6: one snapshot, pure resolver, no cache, order under load | resolver and property tests, `tests/domain/evaluation-query.test.ts`, "show a change to the other process as soon as it is acknowledged", "one edit seen from both sides", `tests/checker/check.test.ts`, the M5-T06 run | Absence of a cache is by inspection; one serialized writer in the benchmark |
| D12/D13: raw numeric tokens, no coercion, poisoned keys, exact integers | `http/mutation.test.ts` ("numbers must be written as non-negative safe integers", duplicate keys, `__proto__`), `packages/shared/test/`, `scripts/probes/json-source-parser.ts` | |
| D14: lists and pages, error precedence, no-store, what is exposed, response validation | `http/reads.test.ts`, `history.test.ts`, `edit-refusals.test.ts`, `security.test.ts`, `evaluation.test.ts` | |
| D15: initialization without replacement, lifecycle, static UI | `tests/init/`, `apps/api/test/lifecycle.test.ts`, `http/pages.test.ts`, `tests/browser/shell.spec.ts` | Clean checkout (M6-T03) |
| D16: confirmed rollback or unknown, quarantine, contention, no blind retry | `services/management.test.ts`, `tests/failure/faults.test.ts`, `persistence/quarantine.test.ts`, `tests/browser/recovery.spec.ts` | |
| D17: local-only safeguards, bounds, logs, readiness, backup and checkpoint | `http/security.test.ts`, `logging.test.ts`, `health.test.ts`, `reads.test.ts`, `docs/evidence/m5-t06/checkpoint-report.md` | Backup and maintenance instructions (M6-T01) |
| D18 O23 to O26: workload, accounting, independent checking | `tests/load/`, `tests/checker/`, `docs/evidence/m5-t06/` with `recount.py`, the auditor's own recount | Raw trace is kept only locally; its hashes are recorded |
| D18 O28: quality gates, real environments | `npm run verify`, `verify:negative`, the CI run above | Branch protection not checked |
| D19: real history, honest scope | Git history; this file | README, decisions, release and hand-back (M6, M8) |

Open gaps: browser tests in Chromium only; no screen-reader trial; performance
measured on the reference Mac only; branch protection not checked (it needs repository access).

## M5-T07 decision

**Approved by the owner on 2026-12-14, at `4502199`:** M5-T07 is Verified, with
the open items above accepted.

## M5-T08 — audit of core acceptance

An independent agent audited `47ca4db` on 2026-12-14. Verdict: accept after fixes
to tests and documents; no defect found in the write transaction or the security
boundary, by reading and by its own probes. Rows follow the order of
`REQUIREMENTS.md`; paths without a prefix are under `apps/api/test/`.

| AC | Result | Evidence |
|---|---|---|
| R1.1 sets of features and limits | Pass | `http/mutation.test.ts`, `tests/browser/pages.spec.ts`, `recovery.spec.ts` |
| R1.2 to R1.4 plan grant, override grant, override revoke | Pass | `http/evaluation.test.ts`, exact bodies |
| R1.5 isolation | Pass | `tests/domain/evaluation-query.test.ts`, `http/mutation.test.ts` "without touching anyone else" (strengthened after the audit) |
| R2.1 load targets | Pass at `69bbbea` | `docs/evidence/m5-t06/` |
| R2.2 every decision correct during edits | Pass, within the M5-T06 limits | the recount; `tests/failure/faults.test.ts` "one edit seen from both sides" |
| R3.1 working application | Pass | the other rows; the clean checkout below |
| R4.1 to R4.3 numeric limit, tier, typed overrides | Pass | `http/evaluation.test.ts`, `services/management.test.ts` (unknown tier, added after the audit) |
| R5.1 explanation | Pass | `http/evaluation.test.ts`, whole-body comparison |
| R6.1 to R6.3 edit, refuse, no partial write | Pass | `http/mutation.test.ts`, `history.test.ts`, `remove.test.ts`, `services/management.test.ts`, `tests/failure/faults.test.ts` |
| R7.1 to R7.3 operate in the UI | Pass, Chromium only | `tests/browser/`; the auditor's own walkthrough |
| Q1.1 tests findable, coverage and reasoning clear | **Open** | A written test strategy is M6-T01 |
| Q1.2 claims backed by runnable evidence | Pass after fix | An unreproducible timing figure was removed from `DECISIONS.md` |
| Q2.1 quality enforced | Pass | `npm run verify`, CI |
| Q2.2 pick up, run, verify, release | **Open** | Reviewer README and release steps are M6-T01 and M6-T03 |
| Q2.3 definition of done | Pass by inspection | `TASKS.md` section 11 |

**Fixed after the audit** (not re-reviewed): the isolation test now compares the
other accounts while the grant is in force, where a leaked revoke had been
invisible; an unknown or wrongly cased tier is now refused by a named test, where
only one property test had covered it; seven test files got header comments; a
stale README line. Both new checks were shown to fail against a planted fault.
**Left as is:** a traversal request such as `/assets/%2e%2e/x` answers 400 naming
`/body`; nothing is disclosed.

**Performance evidence still applies:** since `69bbbea` nothing changed under
`apps/*/src`, `packages/`, the load, checker or report code or the lockfile. The
only change under `tests/reference` is a header comment in one test file.

**Not checked by anyone:** Linux beyond the owner-reported CI runs, a screen
reader, other browsers, override edits seen from both sides under load.

**Clean checkout:** at `bb718cc`, a fresh clone ran `npm ci`, `db:init`, `build`,
served requests, stopped cleanly and passed `npm run verify` (2,059 and 18
browser tests), leaving no uncommitted file:
[log](evidence/m5-t08/clean-checkout.log). Same machine, not a new one; the
README walkthrough is M6-T03.

## M5 gate decision

**Approved by the owner on 2026-12-14:** M5-T08 is Verified and milestone M5 is
approved, with the open items and limits above accepted. The owner gave the
approval on condition that CI passed on `8b85267`, then **reported it green**; no
run link was given and the lead did not open the run. `main` is unchanged and
nothing is merged.

## M6-T01 and M6-T02 — reviewer README and decisions

[`README.md`](../README.md) is the reviewer guide; [`DECISIONS.md`](../DECISIONS.md)
was about two pages (under 800 words) at the time.

At `e435340`, from a fresh clone on the reference Mac (E1), the README's steps
were followed: `npm ci`, `db:init`, `build`, `npm start`, the `curl` example, the
five example checks and the plan edit, account override and conflict walkthroughs
in Chromium (by script), a stopped-server copy and restore (no `-wal` file was
left, so restoring one is untested), and a refused second `db:init`. The integrity-check command, added after review, was run once.

An independent agent reviewed both: accept after fixes. Fixed, **not
re-reviewed**: a false statement that a failed write is always `not_committed` (a
failure at commit is `unknown` and can take the server out of service until
restart); the missing power-loss limit; release, backup and restore advice;
omitted value types, cuts and limits; smaller wording.

A second review, by another assistant at `7c8ee34`: accept after fixes. Applied,
**not re-reviewed**: restore steps that account for reused revision tokens,
verification stated by commit, narrower guarantee, timeout and performance
wording, a shorter `DECISIONS.md` with a trigger for leaving SQLite and one
concrete example of directing the agents.

**Approved by the owner on 2026-12-14, at `0c5e36f`:** M6-T01 and M6-T02 are
Verified.

## M6-T03 — historical core baseline

**Candidate: `9494076` on `m6-handoff`**, pushed with the owner's authorization;
`main` is unchanged and nothing is merged.

| Check | Result |
|---|---|
| Clean checkout following the README | Pass on the reference Mac: setup, `curl`, five checks, edit, override and conflict walkthroughs, stopped-server backup and restore, integrity command, refused second `db:init`, `npm run verify` (2,059 and 18 browser tests), no uncommitted file: [log](evidence/m6-t03/clean-checkout.log) |
| Benchmark provenance | The `69bbbea` run still applies: since then no change to application, shared, load, checker or report code, the lockfile or Node version; only test scripts in `package.json` and one test comment |
| No secrets or databases tracked | No tracked database, `var/` file or `.env` |
| CI on the candidate | Passed on `9494076`, **as reported by the owner** on 2026-12-14; no run link was given and the lead did not open the run |
| Tag of the core baseline | `core-baseline-m6` on `9494076`, local only, not pushed |

The candidate's own `README.md` names `8b85267` as the latest Linux run, which
was true when it was committed; refresh that section with the final results (M8).

Still pending for submission: the optional-scope disposition (M7), a benchmark on
the exact final commit, final CI, tag, reviewer access, and sending the link
(M8). The restore of a leftover `-wal` file is untested.

## Owner UI fixes after M6-T03 was marked ready

The owner asked for eleven changes (listed in the working decision log, in Git history: `git show 0c49701^:docs/DECISION_LOG.md`). Ten are screen
changes; one changes the account detail response. They touch verified M3-T01 and
M4 work, so those tasks are back to Ready for verification. `9494076` is no
longer the core candidate, so M6-T03 is back to In progress.

- `npm run verify` on the changed tree: exit 0, 2068 tests in 54 files and 18
  browser tests.
- New checks: each current value equals the entitlement check’s answer for that
  account and capability; it follows a plan edit and a revoke; an account with a
  plan grant of the wrong type fails closed; the identity default is sent; no
  capability list before an account is picked.
- Not done: CI, and no new benchmark. The M5 benchmark figures are for
  `69bbbea`; `apps/api/src` has changed since (the account detail read, which the
  benchmark does not call), so they are not carried to the new version. M8 runs it
  again on the final commit.

Independent review of `3561d07` by a separate agent: accept after fixes. In a
scratch copy it got 2068 passing tests and 360 current values equal to the check;
it did not run the browser tests or look at the screens.

Fixed after it:

- an override pointing to a missing capability was dropped from the account page
  where it used to fail closed;
- an edit made before the identity list loaded, or after it failed, was recorded
  with no name (saving now waits, and the list can be asked for again);
- after two saves that could not be read back, a card could show an older
  inherited value as current;
- badges and that last case had no test;
- result buttons on the check page now name the ID and plan to screen readers;
- stale statements in the README and tracker.

After the fixes, `npm run verify` exit 0: 2071 tests and 18 browser tests.

Accepted as they are: conflict and unknown-outcome notices still say “No override
(plan applies)”, which describes the entry; one invalid plan grant now makes the
account page fail for every account on that plan, rather than show part of it;
open pages do not refresh when someone else edits, as before.

## Plan descriptions, demo data and check result

A schema change (migration 003), a new demo seed and three screen changes, asked
for by the owner. M1-T02, T04, T05 and T06 are back to Ready for verification.

- `npm run verify` at `b1d625e`: exit 0, 2084 tests in 54 files and 18 browser
  tests.
- Acceptance seed fingerprint unchanged, `93ba6248…`; demo is now `68ac1236…`.
- New checks: descriptions served and shown; an over-long one fails closed; the
  demo’s plans step up; its revokes take only what a plan gives.
- A database from before this change is refused at startup and must be created
  anew; there is no in-place upgrade.
- Not done: CI and benchmark. The schema changed, so M8’s run is on the new one.

## Latest changes and their review

After `b1d625e` the owner asked for a note on account history (`6efbdd6`) and the
wording “Checked at” (`f58e120`). At `f58e120`, `npm run verify` passed (2085
tests, 18 browser) and `npm run verify:negative` gave 8 PASS. M4-T06 is back to
Ready for verification.

A separate agent reviewed `b244e1f..f58e120`: accept after fixes. It found the
acceptance seed and fixtures identical, a database from before the change refused
with its main file unchanged, and the README’s five demo cases matching.

Fixed after it: stale README status and upgrade note; a very large value widened
the check page on a phone; an out-of-date result still called its value resolved;
bad-text plan descriptions were untested; the browser tests’ order comment was
false; M4-T06’s status.

After the fixes, `npm run verify`: exit 0, 2087 tests and 18 browser tests.

Left for the owner to decide:

- the Free plan grants no named users at all, though its description mentions a
  small team (changing it alters the demo seed, so databases are made again);
- account 39 revokes Free’s export limit of zero, which takes nothing away;
- a blank plan description would be served as blank (nothing can write one).

## Free plan user limit — initial handoff

At the owner’s request the Free plan now gives three named users and no monthly
exports (demo generator version 3, fingerprint `fffc6410…`; the acceptance
fingerprint is unchanged). Expected values in the tests and the README were
updated, but **no test was run**, at the owner’s request, and there was no review.
The results above are for the earlier demo seed. See the clean-checkout run below
for the updated seed.

## M6-T03 — current candidate

The clean-checkout candidate on `m6-handoff` was
`79d3ef1b9b3145b2be1a0958960bed01b9ae737e`. The follow-up commit records the
evidence and updates the README and tracker. The baseline tag still points to
`9494076`.

| Check | Actual result |
|---|---|
| Clean local clone | macOS 14.4.1 arm64, Node 26.15.0 and npm 11.21.3. `npm ci`, `npm run db:init`, `npm run build`, `npm start` and `npx playwright install chromium` passed. The walkthrough used port 3327 and the clone’s demo database. |
| HTTP and Chromium walkthrough | The README curl and all five cases matched. The Pro edit resolved to 30 and appeared in history, adding and removing an override changed the check as expected, and the competing save preserved both the saved value and the stale draft. |
| Backup, restore and initialization | Stopped-server backup contained the database file alone. The restored copy passed `integrity_check` and served the same value and history. A second `db:init` exited 1 and left the original database checksum unchanged. |
| `npm run verify` | Exit 0. 2,087 tests in 54 files and 18 Chromium browser tests passed. Git status was clean afterward. |
| CI and benchmark | CI for this revision is pending a push authorized by the owner. The recorded acceptance benchmark is from `69bbbea`; the current schema and application have changed since that run. The final benchmark is pending M8. |

[Sanitized clean-checkout log](evidence/m6-t03/clean-checkout-79d3ef1.log).
The historical log remains in the original checkout.

Reviewed `6efbdd6..d281a25` and inspected the extra `79d3ef1` commit before
testing. No code changes from this review were needed for the walkthrough.
The browser suite shares one database and relies on the current test file
order, which the full run exercised. The README now explains the build’s
database compatibility, the zero override, how to set up a competing edit,
and how to start the restored copy.

On the current seed, account 39 belongs to Free and its export check is denied
by default. Free has no export grant and the account has no export override.
The no-op export revocation was a finding on the earlier seed. Blank plan
descriptions and plan-change entries in account history remain owner decisions.
A backup with a leftover WAL file was outside the exercised case.

## M6 gate — owner approval

On 14 December 2026 the owner approved M6-T03 and the M6 gate (“Yes, approve
M6”). Not recorded here at that time: a CI result for `79d3ef1` or `21453fe`.
The benchmark rerun is a separate task. The tasks reopened by the later changes
(M1-T02, T04, T05, T06, M3-T01 and M4-T01 to T07) are unchanged by this entry.

## M7-T01 — two instances agree (S3)

Commit `1293020`, macOS 14.4.1 arm64, Node 26.15.0: exit 0, 7 tests passed.
`npm run test:s3` builds, initializes one demo database, starts two server
processes on it and runs seven tests ([report](evidence/m7-t01/report.json)):

- both give the same whole answer, matching the independent reference model, for
  all 360 account and capability pairs;
- an edit made through either one is seen by both once acknowledged;
- during 60 alternating plan edits (override edits are checked one at a time), every answer matches the committed state at the
  revision it reports, which is never older than the last acknowledged edit;
- of two competing saves exactly one commits; with the database locked neither
  writes and both still answer;
- both list the same history, holding exactly the accepted edits.

Five runs in a row passed before the review fixes. As a check that it can fail, the second process was
pointed at a copy of the database: five of the seven tests failed (the two that
involve no edit passed), and the change was then removed. One machine only; this
says nothing about several hosts. Not part of `npm run verify` or CI.

A separate agent reviewed `9a5d79c`: accept after fixes, all minor. It broke the
built server in a copy (cached results, stale policy, a token check outside the
write transaction) and the test failed each time. Its five findings are fixed in
`1293020`, which was not reviewed again.

Rerun at `3fb5103`, after the later account-list and editor changes: exit 0, 7 of
7, on a clean tree. The linked report is from this run.

## Owner fixes after the M6 gate (14 December 2026)

The M6-T03 approval above predates these, which the owner asked for afterwards:
`ef2f19c` (search anywhere), `6299679` (plan names once, page count) and
`3fb5103` (no Edit on a yes/no plan grant), with `a9d1e5f` from the first cloud
deployment. A separate agent reviewed them with the unpushed documents: accept
after fixes (focus landing on Remove, an untested ID-match total, the page number
not announced, records behind the code). Fixed in the commit that adds this
section; the fixes were not reviewed again.

## M7-T05 — private cloud server (B1)

[Record](evidence/m7-t05/deployment.md). Deployed on 14 December 2026; the first
deploy failed on a missing system library, fixed in `a9d1e5f`. Then from a fresh
clone at `781a873`, on a second temporary server: deployed, `infra/check.sh` 8 of
8 PASS, and `terraform destroy` removed all 5 resources. The first server is kept.
A separate agent reviewed `dba3fb3` (accept after fixes) and later `a9d1e5f`; the
fixes to the first review were not reviewed again. **Verified:** on 14 December 2026
the owner approved M7-T05 (“Yes, record it”), with those limits and those in the
record.

## M8-T01 — release checks so far (14 December 2026)

On a fresh clone at `be48c75`, macOS, Node 26.15.0: `npm ci` exit 0;
`npm run verify` exit 0 (2094 tests, 18 browser tests); `npm run test:s3` 7 of 7;
`db:init` and start answered ready and served the page. `npm audit`: 0
vulnerabilities. Node 26.15.0 was the newest 26.x listed (7 December, a security
release). The bundled SQLite is 3.54.1: the 2026 entries read on sqlite.org's
advisory page are fixed in 3.54.0 or earlier. 3.55.0 exists; `better-sqlite3`
13.2.0 is its newest release. No database, key or state file is tracked.

### Official speed benchmark at `8832d5d`

On 14 December 2026 (New York time), a fresh, clean clone of
`8832d5d8585bc6b993084276ceed0e4b864c2dc1` ran `npm ci` (exit 0) and then
`npm run benchmark` (exit 0). This was the only benchmark run. The reference Mac
(MacBookPro18,1, Apple M1 Pro, 10 CPUs, 16 GiB, macOS 14.4.1 arm64) was on AC
power. Preflight found no active dev server, tests, builds or other agent work
after the capture helper was stopped. Runtime was Node 26.15.0, npm 11.21.3,
better-sqlite3 13.2.0 and SQLite 3.54.1.

The default acceptance workload offered 2,050 evaluations/s for 60 seconds.
All 123,000 measured evaluations and all 60 edits succeeded (30 plan, 30
override). The window contained 122,996 completions for 2,049.93 evaluations/s,
with four more completions during drain. The independent checker found zero
incorrect or unchecked responses. Evidence validity and performance both passed.

| Latency (ms) | p50 | p95 | p99 | Max |
| --- | ---: | ---: | ---: | ---: |
| From dispatch | 0.51 | 0.88 | 1.46 | 12.18 |
| From due time | 1.34 | 2.26 | 2.77 | 12.83 |

Ran `python3 -I docs/evidence/m5-t06/recount.py <clone>/var/benchmark/2026-12-15T04-16-57.265Z-edits`
(exit 0). The recount matched all 143,560 trace requests to the schedule,
recomputed the rate and latency, and found zero decision mismatches across
143,500 evaluations and zero mismatches between history and intended edits.
[Report](evidence/m8-t01/report.md) · [JSON](evidence/m8-t01/report.json) ·
[Raw file SHA-256 hashes](evidence/m8-t01/raw-sha256.txt)

### Release candidate `8832d5d`: the other checks

- **CI:** run #16 passed on Ubuntu 24.04, seen on GitHub by the agent.
- **Fresh clone, macOS:** `npm ci` exit 0; `npm run verify` exit 0 (2094 tests, 18
  browser tests); `npm run test:s3` 7 of 7; `db:init` and start answered ready and
  served the page. `npm audit`: 0 vulnerabilities.
- **Benchmark record:** the four raw files match their listed hashes, and a second
  run of the recount exited 0 with no decision or history mismatch. The log grew
  from 0 to 1,170,112 bytes, as in the earlier official run.
- **Acceptance criteria:** read again against this record. R1, R2 and R4 to R7,
  Q1, Q2 and S3 have passing evidence at this commit; B1 was proven at `781a873`
  (`infra/`, `apps/api` and `packages` unchanged since). **Open under R3:** the
  link has not been sent; `DECISIONS.md` still quotes the earlier run’s figures,
  omits the OpenAPI and 500-account cuts, and is at or slightly over two pages.
  This audit is the agent’s own, not an independent one.

**Reviewer shortcuts (after the tag):** `npm run demo`, `check` and `check:all` were
added in `package.json` and `scripts/demo.ts`. On a fresh clone, `npm ci` exit 0 and
`npm run check:all` exit 0 (verify with 2,115 tests including the new script-name
test and 18 browser tests, 8 negative checks, 7 S3 tests); `npm run demo` served
the page and an evaluation on a new database, then reused that database on a second
run, and Ctrl-C stopped it. CI on this commit is not yet seen. The application and
benchmark code are unchanged from `8832d5d`.

**Not done:** the cloud server runs an earlier commit.

## Final review before release (14 December 2026)

A separate agent reviewed `5b06ea2`, including what had not been reviewed before:
accept after fixes. It re-ran `npm run verify`, `verify:negative` (8 PASS) and
`test:s3` on a fresh clone. Fixed afterwards, and not reviewed again: a removal
now opens on Cancel, so two presses of Enter cannot carry it through; the focus
test; stale rows here; dangling references to the removed decision log; the order
of tagging in the README. **Open, for the owner:** the repository’s default branch
is `m0-foundation`; `DECISIONS.md` (length, the OpenAPI and 500-account cuts, two
statements about how agents were directed). D19, `TASKS.md` and D14 were then
brought up to date at the owner’s request (design v0.8.10).

## Reopened tasks — owner approval (14 December 2026)

The owner approved M1-T02, T04, T05, T06, M3-T01 and M4-T01 to T07 as Verified
(“Yes, approve all 12”), after the clean-clone checks above at `be48c75`. The
changes that reopened them had independent review; the small fixes made after the
last review of the screens (`fe3f09b`) were not reviewed again.

## CI failure on `47c639c` (14 December 2026)

[Run 49454249020](https://github.com/hannahhxia/solovis-project/actions/runs/49454249020)
failed one of 18 browser tests on Ubuntu 24.04, so `verify:negative` did not run.
The account page shows a plan’s ID until its name arrives; the test copied the
card’s text in that interval and later compared “pro” with “Pro”. Reproduced
locally by delaying only the first plan read, which gave the same message. The
test now waits for the name; the application is unchanged. Afterwards, locally:
`npm run verify` exit 0, `npm run verify:negative` 8 PASS. CI then passed on the
fix, `8832d5d` (run #16).

## Actual time

M6-T03 takeover, review, clean-checkout walkthrough and evidence update: about
10 minutes of elapsed session time on 14 December 2026.

M0 implementation, review, corrections and gate audit: about 1.75 hours of elapsed session time on 13 December 2026, from about 18:00 to 19:45 EST, including the gate audit and waits for the owner. This excludes planning done before the session and owner time.
M1 batch 1A: under half an hour of elapsed session time on 13 December 2026, ending about 20:20 EST; independent review and corrections added about 10 minutes.
M1 batch 1B (T03, T05), including independent review and corrections: under 20 minutes of elapsed session time on 13 December 2026, ending about 20:40 EST.
M1 batch 1C (T06, T07), including review, corrections and gate record: about 21:18 to 21:30 EST on 13 December 2026, elapsed session time.
M2 batch 2A (T01, T02), including three review rounds and corrections: about 21:50 to 22:25 EST on 13 December 2026, elapsed session time.
M3 (T01 to T05), including reviews and corrections: commits from 00:06 to about 10:00 EST on 14 December 2026, including waits for the owner; working time was not measured separately.
M4 (T01 to T07), including reviews and corrections: commits from about 10:15 to 12:35 EST on 14 December 2026, including waits for the owner; working time was not measured separately.
M5-T01 to T05, including review and fixes: commits from 13:19 to 14:31 on 14 December 2026, elapsed session time.
M5-T06 to M6-T02: commits continue to the evening of 14 December 2026. Over the
whole implementation, counting gaps of up to 45 minutes between commits, about 14
hours of activity including agent runs and waits; planning before the first
commit is not included. Accepted by the owner with M6-T02. Counted the same way
after the later work that day, it is about 17 hours, the figure in `DECISIONS.md`.
