# Solovis Entitlements Service — implementation task list

**Status:** v1.2 reconciled planning baseline · 13 December 2026 · implementation not started or verified.

**Authority:** `REQUIREMENTS.md` is the sole source of requirements; `TECHNICAL_DESIGN.md` v0.8.2 (D1–D19, O01–O33) controls the selected design; `DECISIONS.md` is the working decision record. This tracker translates those documents into execution, not new requirements. Requirements and technical design are unchanged; owner-approved hosting is recorded in DECISIONS.md. No repository, installed dependencies, code, benchmark or CI result has been inspected beyond the supplied planning documents. All proposed paths and task splits below are planning choices, subject to routine adjustment without changing design guarantees.

## 1. Implementation overview

Build a TypeScript modular monolith (Fastify, React/Vite/Tailwind, SQLite WAL via better-sqlite3, npm workspaces). Each institutional customer has exactly one plan. Sparse plan grants and account overrides support boolean true, safe nonnegative integer (including zero) and unordered enum. Revoke denies; remove override restores inheritance. The authoritative backend reads one coherent committed snapshot including the highest history ID, resolves deterministically and returns a complete structured explanation. Writes are single-entry, token-conditional and atomic with append-only history; ambiguous outcomes must never be blindly retried. Local synthetic demo only, no authenticated identity or external deployment in core.

- M0: pin tools, steering, strict shared contracts and enforceable checks.
- M1: independent model, pure resolver, six-table schema, reproducible fixtures, safe initialization, indexed evaluation.
- M2: representative real HTTP read/write, independent trace proof-of-feasibility and documented go/no-go.
- M3: complete management API, history, strict validation, failures, local safeguards.
- M4: built same-origin admin UI, recovery and real browser tests.
- M5: complete independent checker, sustained 100k benchmark, process/fault tests, quality and acceptance audit.
- M6: verified core baseline, handoff docs/evidence and actual time.
- M7: optional same-host S3 first; S2 and B1 decisions independently afterward; no obligation to attempt.
- M8: final verified committed release and actual reviewer link handoff.

**Risk focus:** native runtime/SQLite compatibility and integer parsing (M0); no-clobber initialization and coherent reads (M1); FULL durability commit/lock/checkpoint effects on synchronous Node, real HTTP and independent checker viability (M2); false success/rollback claims, unsafe input and local browser boundaries (M3–M4); benchmark workload validity and oracle independence (M5).

**Performance baseline (D7/O25):** 100,000 accounts, 5 plans, 50 capabilities, 125 plan grants, 20,000 overrides, 60 seconds, 2,000 successful evaluation responses/sec completed in measured window, 1 real edit/sec, p50/p95/p99 ≤5/10/20 ms for both HTTP and due-to-completion distributions, zero unexpected failures, zero incorrect or unchecked responses. Targets final and validity minima fixed at the M2 gate (D7 amendment, 13 December 2026); <10 ms p99 aspirational, not mandatory. No arbitrary time estimate or production SLA.

**Tracker convention:** `R1.2` means R1 AC2 (position in canonical requirements, not a new ID); ranges are inclusive. `[ ]` in the task index is authoritative status; task details do not duplicate status. Status starts Not started; use In progress / Blocked / Verified / Deferred / Cut as appropriate, and `[x]` only for verified completion. Agents report Ready for verification; only the human owner/lead approves Verified or cuts, including batch approvals. A designated editor may record an explicit approval. Each task has a default one coherent commit boundary (or a small reviewable series for large tasks); completed-task commits only after checks; explicitly labeled local WIP checkpoints are permitted under AGENTS.md but are not verified or merge-ready; no artificial history. Conditional work is not a core dependency. Record actual evidence path, commands/result, commit SHA, decisions/limitations and reviewer in `docs/EVIDENCE.md` from M0 onward; lead owns updates, M5-T07 audits completeness. Large tasks may be split into smaller stable subtasks after interfaces settle; retain parent ID and acceptance gate.

**Priority classes:** Core = required delivery behavior; Supporting = selected engineering work required for credible verification/delivery; Conditional = selected only on approved trigger or easy OpenAPI generation; Stretch = optional S3. Core and Supporting must pass; optional work never blocks them. Complexity reflects relative implementation/verification difficulty, not time.

## 2. Critical path

The main delivery backbone is workspace/compatibility and shared contracts → schema, seed, safe initialization and resolver → representative mutation/evaluation API → M2 feasibility gate → completed management/security API and integrated UI → controlled process tests and complete checker/load-runner integration → sustained benchmark and core audit → handoff → exact final release. M2-T04 establishes the trace/model interface; M5-T03 and M5-T04 can develop independently against it (M5-T05 joins both with the live runner). M7 is optional and never on the required path. Relative task complexity is not a duration estimate.

Milestone gates remain binding: M0 → M1 → M2 → M3 → M4 → M5 → M6 → M8. After M2 passes, M4-T01/T02 may prepare against frozen schemas (T02 may use the reviewed T01 shell interface before final integration verification) while M3 is under way; all real page/API integrations and M4-T07 must satisfy their dependencies and M3 security gate. M5 checker preparation may overlap M3/M4 once its individual inputs are stable and M2 passes; final M5 benchmark waits for integrated UI/process/checker evidence. Do not proceed on failed guarantees. Shared interface changes go through the lead.

## 3. Task index

| ID | Title | Direct dependencies | Complexity | Priority | Status |
|---|---|---|---|---|---|
| M0-T01 | Repository steering and initial history | — | Small | Supporting | [x] Verified |
| M0-T02 | Pin workspace and runtime | M0-T01 | Medium | Supporting | [x] Verified |
| M0-T03 | Validate native SQLite compatibility | M0-T02 | Medium | Supporting | [x] Verified |
| M0-T04 | Enforce base quality gates and CI | M0-T02 | Medium | Supporting | [x] Verified |
| M0-T05 | Define shared wire/domain contracts | M0-T02 | Medium | Core | [x] Verified |
| M1-T01 | Implement pure resolver and value rules | M0-T05 | Medium | Core | [x] Verified |
| M1-T02 | Build independent reference model | M0-T05 | Medium | Supporting | [ ] Ready for verification |
| M1-T03 | Property-test domain and isolation | M1-T01, M1-T02 | Medium | Supporting | [x] Verified               |
| M1-T04 | Create STRICT schema and connection settings | M0-T03 | Medium | Core | [ ] Ready for verification |
| M1-T05 | Generate versioned demo and acceptance fixtures | M1-T01, M1-T02, M1-T04 | Medium | Core | [ ] Ready for verification |
| M1-T06 | Implement safe offline initialization | M1-T04, M1-T05 | Large | Core | [ ] Ready for verification |
| M1-T07 | Implement coherent evaluation query and mapping | M1-T04, M1-T05 | Medium | Core | [x] Verified               |
| M2-T01 | Compose minimal Fastify app and evaluation route | M0-T04, M0-T05, M1-T01, M1-T06, M1-T07 | Medium | Core | [x] Verified |
| M2-T02 | Implement atomic single-entry mutation transaction | M1-T01, M1-T04, M1-T06 | Large | Core | [x] Verified |
| M2-T03 | Expose representative plan and override edit routes | M2-T01, M2-T02, M0-T05 | Medium | Core | [x] Verified |
| M2-T04 | Prototype independent trace checker | M1-T02, M2-T03 | Medium | Supporting | [x] Verified |
| M2-T05 | Measure real HTTP feasibility and SQLite risks | M2-T03, M1-T05 | Large | Supporting | [x] Verified |
| M2-T06 | Decide architecture and performance gate | M2-T04, M2-T05, M1-T03 | Small | Supporting | [x] Verified |
| M3-T01 | Complete management catalog/detail reads | M2-T06 | Medium | Core | [ ] Ready for verification |
| M3-T02 | Complete history query and pagination | M2-T06 | Medium | Core | [x] Verified |
| M3-T03 | Finish conditional remove and mutation error contracts | M2-T06 | Medium | Core | [x] Verified |
| M3-T04 | Operational lifecycle, failure classification and diagnostics | M3-T03 | Medium | Core | [x] Verified |
| M3-T05 | Enforce local transport and browser safeguards | M3-T04 | Medium | Core | [x] Verified |
| M3-T06 | Generate OpenAPI if straightforward | M3-T01, M3-T02, M3-T03, M3-T05 | Small | Conditional | [ ] Cut (owner approved; shared schemas and response tests retained) |
| M4-T01 | Build UI shell and same-origin delivery | M2-T06, M0-T05 | Medium | Core | [ ] Ready for verification |
| M4-T02 | Implement typed fetch and edit recovery primitives | M4-T01 | Large | Core | [ ] Ready for verification |
| M4-T03 | Implement plan list and grant editors | M4-T02, M3-T01 | Medium | Core | [ ] Ready for verification |
| M4-T04 | Implement account search and override editors | M4-T02, M3-T01 | Medium | Core | [ ] Ready for verification |
| M4-T05 | Implement check entitlement and explanation view | M4-T02, M2-T01, M3-T01 | Medium | Core | [ ] Ready for verification |
| M4-T06 | Implement reusable subject history panel | M4-T02, M3-T02 | Medium | Core | [ ] Ready for verification |
| M4-T07 | Verify integrated admin workflows and recovery | M4-T03, M4-T04, M4-T05, M4-T06, M3-T05 | Medium | Core | [ ] Ready for verification |
| M5-T01 | Build controlled competing-writer and failure suite | M3-T05, M2-T02 | Large | Core | [x] Verified |
| M5-T02 | Implement sustained HTTP workload and capture | M2-T05, M3-T03, M3-T02 | Large | Core | [x] Verified |
| M5-T03 | Complete independent mutation/history/state checker | M2-T04, M3-T02 | Large | Core | [x] Verified |
| M5-T04 | Complete every-read semantic and real-time checker | M2-T04, M1-T02 | Large | Core | [x] Verified |
| M5-T05 | Implement benchmark reporting and acceptance controls | M5-T02, M5-T03, M5-T04 | Medium | Core | [x] Verified |
| M5-T06 | Measure checkpoint cost and run final sustained benchmark | M5-T05, M5-T01, M4-T07 | Large | Core | [x] Verified |
| M5-T07 | Integrate final enforced verification and evidence index | M5-T01, M5-T04, M4-T07, M0-T04 | Medium | Supporting | [x] Verified |
| M5-T08 | Audit core acceptance and integrated build | M5-T06, M5-T07 | Medium | Supporting | [x] Verified |
| M6-T01 | Complete reviewer README and reproducibility guide | M5-T08 | Medium | Core | [x] Verified |
| M6-T02 | Finalize concise decisions and core evidence package | M5-T08 | Medium | Supporting | [x] Verified |
| M6-T03 | Freeze verified core release candidate | M6-T01, M6-T02 | Small | Core | [x] Verified |
| M7-T01 | Demonstrate independent-instance agreement (S3) | M6-T03 | Medium | Stretch | [x] Verified |
| M7-T02 | Reassess outage stretch independently (S2) | M7-T01 | Small | Conditional | [ ] Deferred |
| M7-T03 | Reassess cloud bonus independently (B1) | M7-T01 | Small | Conditional | [x] Verified |
| M7-T04 | Implement and verify approved outage design (S2) | M7-T02 | Large | Conditional | [ ] Deferred |
| M7-T05 | Implement and verify approved cloud deployment (B1) | M7-T03 | Large | Conditional | [ ] Ready for verification |
| M8-T01 | Verify final committed release and scope disposition | M6-T03 | Medium | Core | [ ] Not started |
| M8-T02 | Prepare reviewer access and submit repository link | M8-T01 | Small | Core | [ ] Not started |

## 4. Detailed tasks

### M0 — Foundation

#### M0-T01 — Repository steering and initial history

- **Priority:** Supporting · **Complexity:** Small (bounded configuration, review or decision).
- **Objective:** Establish authoritative instructions before agents change code.
- **Requirements / ACs:** R3.4–7 Q2.1–3.
- **Design:** D12 D19 O05 O29.
- **Dependencies:** None. Milestone gate rules also apply.
- **Ownership:** root docs / Git.
- **Implementation scope:** Initialize or inspect Git; preserve source docs; place canonical REQUIREMENTS.md, TECHNICAL_DESIGN.md, TASKS.md, AGENT_PROMPTS.md and AGENT_WORKFLOW.md at repository root alongside DECISIONS.md; create docs/EVIDENCE.md and docs/evidence/ for sanitized longer reports, with raw traces/logs/DBs in ignored runtime directories; adopt reconciled concise AGENTS.md with authority hierarchy, ownership, strict checks, no scope expansion, no fabricated results, escalation; confirm each selected coding tool actually loads root AGENTS.md, using a minimal native pointer (e.g. CLAUDE.md) or explicit startup instruction where needed, and record actual check; README first line exactly `reqs not read`; ignore runtime DBs, traces, secrets and build outputs; record actual work/time and genuine initial commit. Owner creates a private GitHub repository, enables Actions and authorizes initial push; agents may create local commits/branches, but pushes require explicit authorization, and agents never create remotes, alter visibility or grant access. Record repository URL and push permissions without credentials; keep optional transcripts private unless separately approved. Commit subjects start with task ID; body records direction and actual verification; no release squash.
- **Out of scope:** No application code or fake history.
- **Deliverables:** AGENTS.md, README.md stub, .gitignore, initial commit. Canonical planning/agent docs, docs/EVIDENCE.md and private remote configuration (owner action).
- **Acceptance:** Source requirements/design unchanged, README first line exact, instructions and ignore rules present; instruction-loading check demonstrated for selected tools or explicitly unresolved before using that tool; actual Git history visible. Private hosting and authorized push established or explicitly pending; no public disclosure.
- **Verification:** Inspect git status/log/diff, README first line and ignore rules; review AGENTS.md against O29; record tool instruction-loading checks and evidence paths.
- **Parallelization:** Serial first; lead owns authority and Git.

#### M0-T02 — Pin workspace and runtime

- **Priority:** Supporting · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Establish reproducible build substrate.
- **Requirements / ACs:** Q2.1–2.
- **Design:** D11 D12 D15 O01 O04 O05 O12.
- **Dependencies:** M0-T01. Milestone gate rules also apply.
- **Ownership:** root package manifests / workspaces.
- **Implementation scope:** Create ESM npm workspaces apps/api, apps/web, packages/shared; verify supported Node 26 LTS candidate 26.15.0 and npm, compatible Fastify v5, TypeBox/provider/Ajv, React/Vite/Tailwind/Router and tooling; pin versions/lockfile, .nvmrc, engines; check native package availability and security advisories; test source-aware JSON.parse reviver context.source on canonical and noncanonical tokens.
- **Out of scope:** No unverified version claim or alternative stack in parallel.
- **Deliverables:** package manifests, lockfile, .nvmrc, compatibility notes.
- **Acceptance:** Clean npm ci and basic imports/builds work on tested environment; candidate verified or documented blocker; source-aware parser capability established.
- **Verification:** Fresh install, version commands, dependency review, parser probe, simple TS/HTTP smoke; document actual OS/arch.
- **Parallelization:** Serial workspace manifest/lockfile owner.

#### M0-T03 — Validate native SQLite compatibility

- **Priority:** Supporting · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Remove native-install and unsafe-engine risk.
- **Requirements / ACs:** supports R2.1 Q2.2.
- **Design:** D12 D16 O02 O15 O18.
- **Dependencies:** M0-T02. Milestone gate rules also apply.
- **Ownership:** persistence compatibility probe.
- **Implementation scope:** Run better-sqlite3 native smoke on macOS ARM64 and Linux x64 (use CI when needed); record embedded SQLite version and check applicable WAL-reset fix/relevant advisories; test STRICT, JSON, WAL, FULL, foreign_keys, recursive_triggers, transactions and checkpoint support; fail startup on unsafe version later.
- **Out of scope:** No second driver implementation; node:sqlite fallback only after documented reassessment.
- **Deliverables:** Compatibility probe and actual environment matrix.
- **Acceptance:** Both environments verified or explicitly flagged unavailable; safe embedded version and required features demonstrated before runtime use.
- **Verification:** npm ci + native probe per architecture; verify SQLite release/security evidence, rollback/commit and WAL read; save output.
- **Parallelization:** Parallel M0-T04/T05 after pins; request any dependency edits from T02 owner.

#### M0-T04 — Enforce base quality gates and CI

- **Priority:** Supporting · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Make quality mechanical from first code.
- **Requirements / ACs:** R3.4 Q1.1 Q2.1–3.
- **Design:** D12 D18 D19 O05 O28 O29.
- **Dependencies:** M0-T02. Milestone gate rules also apply.
- **Ownership:** root scripts / CI.
- **Implementation scope:** Strict TS including noUncheckedIndexedAccess, exactOptionalPropertyTypes, noImplicitReturns, noFallthroughCasesInSwitch, forceConsistentCasingInFileNames; ESLint typed safety/React hooks, Prettier, Vitest/fast-check/V8 scaffolding; browser-specific setup in M4-T01; root build/dev/start/typecheck/lint/format/test/verify command contracts; CI Linux pinned actions/runtime npm ci; first-line check; add actual suites as implemented; no passing stub claim. Enforce raw README first-line bytes (no BOM or trailing whitespace); lint/typecheck tests and benchmarks. Restrict reference-model and independent-checker imports from production API or runtime policy helpers (including shared semantic helpers); shared type-only imports allowed. Test the restriction with a deliberately forbidden import; do not restrict unrelated test infrastructure.
- **Out of scope:** Full browser/concurrency/performance gates added later.
- **Deliverables:** configs, CI workflow, root scripts, initial checks.
- **Acceptance:** Initial verify fails on deliberate lint/type/format/README violation, passes on current scaffold; CI runs same command. GitHub Actions runs npm run verify on the private repository; if hosting is temporarily unavailable, local verified checks may pass M0 with CI explicitly pending, but actual CI is mandatory by M5 and final release.
- **Verification:** Run initial verify and negative checks; record CI link/result once available. Demonstrate forbidden import fails enforcement, then remove the fixture or run it as a dedicated negative test.
- **Parallelization:** Parallel M0-T03/T05; serialize root manifest/script changes with T02 owner.

#### M0-T05 — Define shared wire/domain contracts

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Freeze contract boundary for API and UI.
- **Requirements / ACs:** R1.2–4 R4.1–3 R5.1 R6.2.
- **Design:** D1 D2 D4 D12 D13 D14 D15 D16 O03 O07 O09 O10 O11 O12 O16 O17 O24.
- **Dependencies:** M0-T02. Milestone gate rules also apply.
- **Ownership:** packages/shared.
- **Implementation scope:** TypeBox inferred schemas for identifiers/catalog, grant/revoke, revision, evaluation explanation, management reads/lists/mutations/errors/history; strict object/union branches, nullable vs absent, no-store contract, outcome details; all D14 field names, reason/actor constraints, safe integer limits and canonical query syntax helpers where structural; do not import production domain/persistence.
- **Out of scope:** No browser resolver, no HTTP wiring, no independent oracle sharing semantics.
- **Deliverables:** shared exports and schema fixtures/tests.
- **Acceptance:** Valid examples accepted and malformed shapes rejected; schema/type inference aligned; exact contracts available for downstream agents.
- **Verification:** Vitest positive/negative schema tests including mixed union, extra fields, null vs zero, max token; typecheck.
- **Parallelization:** Parallel M0-T03/T04 in shared package; freeze exports before consumers.

### M1 — Domain and persistence

#### M1-T01 — Implement pure resolver and value rules

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Centralize deterministic policy semantics.
- **Requirements / ACs:** R1.2–5 R4.1–3 R5.1 R6.2.
- **Design:** D1 D2 D3 D4 D13 D15 O07 O12.
- **Dependencies:** M0-T05. Milestone gate rules also apply.
- **Ownership:** api/domain.
- **Implementation scope:** Typed capability validation; boolean true only, safe nonnegative integer incl zero, exact unordered enum; override grant/revoke wins, absence inherits current plan, default deny, redundant override retained; full underlying plan grant and override in explanation; resolver I/O-free, no revision generation.
- **Out of scope:** No SQL, HTTP, metering, multiple plans or temporal logic.
- **Deliverables:** domain resolver/value modules, table-driven unit tests.
- **Acceptance:** All valid combinations total and deterministic; invalid values rejected; explanation complete, denial null and zero allowed.
- **Verification:** Unit cases for each source/type/absence/redundancy and boundaries; typecheck.
- **Parallelization:** Parallel M1-T02; no shared rule implementation.

#### M1-T02 — Build independent reference model

- **Priority:** Supporting · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Establish independent ground truth.
- **Requirements / ACs:** R1.2–5 R2.2 R4.1–3 R5.1 Q1.2.
- **Design:** D1 D2 D6 D7 D18 O26.
- **Dependencies:** M0-T05. Milestone gate rules also apply.
- **Ownership:** tests/reference (separate agent).
- **Implementation scope:** Standalone seeded maps and independent resolution, expected edit application and revision/token semantics; no production resolver, mutation helpers or SQL mapping imports; define independent manifest data format and model fixtures; cover grant/revoke/inherit/zero/unordered enums and no-ops.
- **Out of scope:** No benchmark scheduler or full history checker yet.
- **Deliverables:** reference model and self-tests, manifest interface.
- **Acceptance:** Known hand-computed examples match; independence review confirms no shared rule code.
- **Verification:** Unit self-tests against hand-authored examples; inspect imports and model assumptions.
- **Parallelization:** Parallel M1-T01 by separate agent; agree manifest format only.

#### M1-T03 — Property-test domain and isolation

- **Priority:** Supporting · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Exercise resolver beyond examples.
- **Requirements / ACs:** R1.2–5 R4.1–3 R5.1 Q1.2.
- **Design:** D1 D2 D3 D6 D18 O05 O26.
- **Dependencies:** M1-T01, M1-T02. Milestone gate rules also apply.
- **Ownership:** domain tests / reference comparison.
- **Implementation scope:** Generate valid combinations, compare complete independent explanation and values; check determinism, precedence, override removal, redundant pinning, zero, account/capability isolation; record fast-check seed/shrink output.
- **Out of scope:** No claim of exhaustive real-world schedules.
- **Deliverables:** property tests with deterministic replay.
- **Acceptance:** All properties pass including accounts sharing one plan; failure seeds reproducible.
- **Verification:** Vitest fast-check and deliberate negative model perturbation; inspect coverage of resolver branches.
- **Parallelization:** Parallel M1-T04/T05 after model and resolver merge; test-only owner.

#### M1-T04 — Create STRICT schema and connection settings

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Enforce stored invariants at the database boundary.
- **Requirements / ACs:** R1.1 R4.1–3 R6.2–3.
- **Design:** D5 D9 D13 D16 D17 O02 O06 O07 O08 O09 O15 O22.
- **Dependencies:** M0-T03. Milestone gate rules also apply.
- **Ownership:** persistence/schema + connection.
- **Implementation scope:** Six tables per D13 plus migration ledger; explicit NOT NULL composite keys, FK/no cascade, JSON scalar/range and effect/value CASE/null guards, history presence/object rules, AUTOINCREMENT bound, append-only UPDATE/DELETE triggers; indexes PK/name NOCASE/history subject; per-connection WAL/FK/recursive triggers/FULL/25ms busy/1000-page checkpoint, fullfsync OFF and record checkpoint_fullfsync; verify settings.
- **Out of scope:** No global counter, tombstones, cross-table type triggers or ORM.
- **Deliverables:** numbered SQL migration, connection factory, real SQLite tests.
- **Acceptance:** I1/I3 schema guards, REPLACE trigger rejection, FK per connection, bound IDs and rollback, correct pragmas; no incompatible engine starts.
- **Verification:** Real-file integration invalid JSON/null/float/range/effect/duplicate/FK/history shape, UPDATE/DELETE/REPLACE, ID exhaustion/rollback; inspect actual PRAGMAs.
- **Parallelization:** Parallel M1-T03; single schema/connection owner.

#### M1-T05 — Generate versioned demo and acceptance fixtures

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Provide repeatable representative sparse policy.
- **Requirements / ACs:** R1.1 R2.1–2 R4.1–3.
- **Design:** D3 D7 D9 D13 D15 D18 O06 O14 O25 O26.
- **Dependencies:** M1-T01, M1-T02, M1-T04. Milestone gate rules also apply.
- **Ownership:** persistence/seed + fixture manifest.
- **Implementation scope:** Generate deterministic demo and 100k-account acceptance profile (5 plans/50 capabilities/125 grants/20k overrides); independent manifest/hash, account ID six-digit positive sequence, one assigned plan, static validated catalog; deliberate hot pairs and unaffected controls, all types/grant/deny/zero/revoke; seeded entries revision 0, no history; fixed seed/version/profile.
- **Out of scope:** No secondary 500-account benchmark or runtime catalog edits.
- **Deliverables:** seed generator, manifest, fixtures/tests.
- **Acceptance:** Counts/hash reproducible across fresh databases; all I1/I2 and seed I4/I5 hold; independent model reads manifest not production rules.
- **Verification:** Compare two independent generated fixtures, DB counts/constraints/types and baseline model; record seed identity.
- **Parallelization:** After schema/model merge; coordinate manifest data only with oracle owner.

#### M1-T06 — Implement safe offline initialization

- **Priority:** Core · **Complexity:** Large (multiple related invariants or substantial evidence work; stage internally and verify at integration).
- **Objective:** Publish a complete database without clobbering existing policy.
- **Requirements / ACs:** R6.3 R3.3 Q2.2.
- **Design:** D9 D13 D15 D16 D17 O14 O18 O22.
- **Dependencies:** M1-T04, M1-T05. Milestone gate rules also apply.
- **Ownership:** persistence/init CLI.
- **Implementation scope:** Explicit db:init; validate path/sidecars incl empty files/symlinks; private same-filesystem temp build, numbered migrations and seed transaction, WAL outside transaction, validate metadata, successful TRUNCATE checkpoint, close/verify no required WAL, fs.link no-replacement publication; EEXIST cleanup only own files; read-only startup metadata/version/seed checks before opening listener, no reseed/migrate on start.
- **Out of scope:** No check-then-rename, online migration, destructive reset or in-place lock.
- **Deliverables:** db:init script, metadata checks, failure/process tests.
- **Acceptance:** Existing target/winner intact; failed seed/checkpoint no published partial DB; concurrent init exactly one winner; unsupported FS fails safely.
- **Verification:** Real temp-file and two-process barrier tests; verify successful init/start check and refusal for missing/invalid schema.
- **Parallelization:** Parallel M1-T07; do not edit its query/mapping. Serialize root script changes.

#### M1-T07 — Implement coherent evaluation query and mapping

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Read policy and revision from one committed snapshot.
- **Requirements / ACs:** R1.2–5 R2.2 R4.1–3 R5.1.
- **Design:** D4 D6 D10 D13 D15 O06 O12 O24.
- **Dependencies:** M1-T04, M1-T05. Milestone gate rules also apply.
- **Ownership:** persistence/evaluation.
- **Implementation scope:** Single prepared indexed SELECT D13 (capability first, left joins, MAX(history.id) coalesce 0); typed mapping distinguishes absence/revoke/unknown account/capability, validates stored types/catalog and revision; no writes/caching; test exact safe-integer SQLite/JS/JSON round trips.
- **Out of scope:** No startup policy cache or per-request integrity scan.
- **Deliverables:** evaluation repository, typed snapshot/errors, query-plan evidence.
- **Acceptance:** I2/I5, exact zero/max, unknown precedence, malformed data fails closed; query uses intended keys.
- **Verification:** Real-file tests, deliberate corrupt fixtures, EXPLAIN QUERY PLAN including history index/MAX; initial snapshot/visibility tests.
- **Parallelization:** Parallel M1-T06; read-only persistence module owner.

### M2 — Minimal API and risk spike

#### M2-T01 — Compose minimal Fastify app and evaluation route

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Expose real HTTP evaluation early.
- **Requirements / ACs:** R1.2–5 R4.1–3 R5.1 R2.2.
- **Design:** D4 D6 D10 D12 D14 D15 D16 O01 O03 O10 O12 O18 O24.
- **Dependencies:** M0-T04, M0-T05, M1-T01, M1-T06, M1-T07. Milestone gate rules also apply.
- **Ownership:** api/app, main, services/evaluation, http/evaluation.
- **Implementation scope:** Factory/config/loopback bind, existing DB checks, evaluation service attaches snapshot revision, GET /v1/accounts/{accountId}/entitlements/{capabilityKey}, strict path/schema response, 200 allow/deny, 404 capability first, safe errors/no-store; baseline body/timeouts, successful evaluation log suppression; stage startup and close; real HTTP startup.
- **Out of scope:** Full management/security/UI later; only trusted loopback spike.
- **Deliverables:** app/main, service/route, inject and network smoke tests.
- **Acceptance:** Full D14 evaluation response actual serialization, no reason/actor leakage; unavailable storage error not denial; works over actual HTTP.
- **Verification:** inject contract cases + built HTTP smoke, check headers, unknown/corrupt/unavailable fixtures. Assert exact serialized JSON key sets and types for all valid combinations of capability type, determining source and override grant/revoke/absence (including zero and MAX_SAFE_INTEGER); denial null, no administrative metadata.
- **Parallelization:** Parallel M2-T02; app/service composition owner.

#### M2-T02 — Implement atomic single-entry mutation transaction

- **Priority:** Core · **Complexity:** Large (multiple related invariants or substantial evidence work; stage internally and review proportionately).
- **Objective:** Establish durable write and OCC boundary.
- **Requirements / ACs:** R1.1 R4.1–3 R6.1–3 R2.2.
- **Design:** D5 D6 D10 D13 D14 D15 D16 O08 O09 O12 O15 O16 O17.
- **Dependencies:** M1-T01, M1-T04, M1-T06. Milestone gate rules also apply.
- **Ownership:** services/management + persistence/writes.
- **Implementation scope:** BEGIN IMMEDIATE, subject then capability then token then value; null create only if absent; token 0 valid, no-op compares token first; insert one history row then guarded insert/update/delete, rollback on any failure; append-only reason/actor, UTC, capture revision/entry inside transaction and acknowledge only after commit; known rollback vs unknown classification; no tombstones, no retry, no async inside tx. Own the internal discriminated outcome contract (committed, no-op, rejected/not committed, unknown) and injectable test-only factory hooks after history insert, after policy write, before commit, and after commit before response; M3-T03 maps outcomes once, M3-T04 owns connection quarantine/readiness and extends hooks for connection faults. No runtime fault switch.
- **Out of scope:** No public fault hooks, bulk, restore or separate counter.
- **Deliverables:** transaction service, narrow SQL write/history helpers, DB integration tests.
- **Acceptance:** One committed change/history ID; no-op/reason-only unchanged; stale/recreated/repeated removal rejected; absent cycle allowed; atomic on injected failures; correct token and global revision.
- **Verification:** Real DB tests for both subject kinds, grant/revoke/remove, redundant override, stale no-op, delete/recreate, absent cycle, ID exhaustion, failure after history and policy writes; check I1–I5. Each fault test proves the intended hook fired and observed the targeted write (history ID/affected row where applicable), then checks policy, history and revision through a separate connection; I4 covers union of current and historical keys.
- **Parallelization:** Parallel M2-T01; freeze narrow transaction interface; independent review before M2-T03.
- **Commit boundary:** One reviewed coherent change or staged related commits, with tests; finish only after integrated verification.

#### M2-T03 — Expose representative plan and override edit routes

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Exercise actual mutation contracts before performance decisions.
- **Requirements / ACs:** R1.1 R4.1–3 R6.1–3 R2.2.
- **Design:** D12 D13 D14 D16 O03 O07 O09 O10 O16 O17.
- **Dependencies:** M2-T01, M2-T02, M0-T05. Milestone gate rules also apply.
- **Ownership:** http/mutation + strict parser.
- **Implementation scope:** Plan and override PUT with create/update/revoke as applicable; strict Ajv body flags false for coerce/remove/defaults, 16KiB bounded source-aware unsigned decimal validation for value/token without losing prototype protections; fixed actor/reason validation, 201/200/409 and outcome envelope; JSON only, no-store, committed result; test serializer on real HTTP; share contract with remove routes later.
- **Out of scope:** No remove HTTP endpoint yet; no regex over arbitrary JSON.
- **Deliverables:** mutation routes/parser/error adapter, contract tests.
- **Acceptance:** Raw fractional/exponent/unsafe tokens rejected, valid zero/max exact; mixed branches/unknown keys/numeric/boolean strings/poison keys rejected; verified committed edits visible immediately.
- **Verification:** inject raw JSON and real HTTP PUT/GET; compare DB/history on every rejected mutation; check safe errors and status. Test literal raw numeric tokens 9007199254740991.4 and 1e-400 for numeric value and expectedRevision; reject both without changing policy/history. Deterministically edit an override and evaluate another account on the same plan and another capability of the edited account: both unchanged.
- **Parallelization:** Serial integrate app + writer; sole HTTP parser owner.

#### M2-T04 — Prototype independent trace checker

- **Priority:** Supporting · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Prove revision-based independent verification is practical.
- **Requirements / ACs:** R2.2 Q1.2.
- **Design:** D6 D18 O23 O25 O26.
- **Dependencies:** M1-T02, M2-T03. Milestone gate rules also apply.
- **Ownership:** benchmarks/checker spike.
- **Implementation scope:** Record small real HTTP trace with intended serialized plan/override writes and complete reads, same monotonic clock, revisions and intervals; corroborate history via direct read-only DB until M3 API exists; compare independent state/explanation, read/write and read/read ordering; inject stale/future/regression and mixed explanation failures. Read/write invocation and completion stamps use process.hrtime.bigint() in one harness process, writer included; record clock source and reject traces with inconsistent/missing clock declarations.
- **Out of scope:** Not final checker, no general arbitrary-writer linearizability claim.
- **Deliverables:** small checker prototype, trace fixtures, feasibility evidence. Versioned trace schema v1 and revision-indexed independent model-state lookup in benchmarks/checker/; evolve this implementation into final checker, no rewrite. Define capture records with M2-T05 before either agent changes the shared format.
- **Acceptance:** Passing overlapping trace and rejected counterexamples; verifies all small trace reads and actual mutations.
- **Verification:** Run synthetic adversarial checker tests + small live trace; review independence and timing ties.
- **Parallelization:** Parallel M2-T05; separate disposable DB; independent checker owner.

#### M2-T05 — Measure real HTTP feasibility and SQLite risks

- **Priority:** Supporting · **Complexity:** Large (multiple related invariants or substantial evidence work; stage internally and review proportionately).
- **Objective:** Quantify likely bottlenecks before UI.
- **Requirements / ACs:** R2.1–2 Q1.2.
- **Design:** D7 D10 D12 D13 D16 D18 O02 O15 O23 O25.
- **Dependencies:** M2-T03, M1-T05. Milestone gate rules also apply.
- **Ownership:** benchmarks/feasibility.
- **Implementation scope:** 10–15s real HTTP tests on 100k profile with/without edits; bounded persistent client pool keepalive below server 5s, warmup/drain transition, serializer/trace overhead, event-loop delay CPU/RSS; measure COMMIT duration distribution as sync proxy, 25ms lock contention with independent process, WAL/checkpoint behavior, query plan including MAX(id) at 10k+ separate history fixture; report settings/fullfsync/checkpoint_fullfsync, platform, actual rates and latency. Before measuring, lead records D7-based go/no-go criteria and reference machine; test the 100k profile with 2,050 offered reads/s and representative edits, full capture, both latency distributions and achieved throughput, no drops/errors; measure scheduling lateness (not a literal zero-lateness requirement), harness event-loop delay and deadline violations. Include representative request-hook/serialization cost; distinguish server and harness metrics. Server emits opt-in JSON event-loop/CPU/RSS/status counts on graceful shutdown, no metrics route. Implement reusable scheduler/client pool in benchmarks/load/ and small tests/support launcher (unique DB, init, loopback port, readiness via evaluation until health route exists, PID, shutdown/cleanup); reuse in browser, process, benchmark and S3 tests. Build separate checkpoint-cost probe once.
- **Out of scope:** No acceptance claim, no relaxed FULL or cache without decision.
- **Deliverables:** feasibility harness/report, query plans, contention/checkpoint observations. Versioned trace v1-compatible capture, reusable launcher/scheduler/checkpoint probe, predeclared feasibility criteria and reference-machine identity.
- **Acceptance:** Actual repeatable metrics and bottleneck analysis, no silent skipped writes, documented failures/limitations.
- **Verification:** Run real built service with deterministic fixtures and contention; inspect raw counts, timings and settings; save commands/results.
- **Parallelization:** Parallel code review of M2-T04, but do not run load measurements concurrently on same machine.
- **Commit boundary:** One reviewed coherent change or staged related commits, with tests; finish only after integrated verification.

#### M2-T06 — Decide architecture and performance gate

- **Priority:** Supporting · **Complexity:** Small (bounded configuration, review or decision).
- **Objective:** Prevent UI investment on unresolved feasibility.
- **Requirements / ACs:** R2.1–2 Q1.2 Q2.3.
- **Design:** D6 D7 D10 D16 D18 D19 O25 O26 O29.
- **Dependencies:** M2-T04, M2-T05, M1-T03. Milestone gate rules also apply.
- **Ownership:** lead / decision record.
- **Implementation scope:** Review compatibility, commit/checker feasibility, real HTTP and query/lock measurements; retain or document justified targets before acceptance; tune query/index/short tx first; escalate material stack, guarantee, durability or cost changes; record actual findings in DECISIONS working notes.
- **Out of scope:** No retroactive target changes, no correctness relaxation.
- **Deliverables:** M2 go/no-go record and evidence links. Dated D7 amendment recording final targets, reference machine and workload validity minima, with owner approval for material changes; summarize in DECISIONS.md.
- **Acceptance:** Explicit go with measured rationale and targets, or blocked with concrete investigation/owner decision; no further milestone until resolved. Compare against predeclared criteria: 2,000 successful evaluations/s, both p50/p95/p99 ≤5/10/20 ms, zero unexpected errors/drops, accounted arrivals and deadlines, correct representative writes/reads. A miss triggers D10 optimization and repeat evidence, not an automatic go. Any material target/guarantee change needs owner approval. Freeze non-vacuous validity minima based on M2 evidence before M5: reads of affected keys before/after writes, overlapping affected-key reads for both edit types, coverage of every value type and determining source; require concrete counts and rationale, not post-hoc acceptance.
- **Verification:** Independent review report and reproduced key commands; record target approval where needed.
- **Parallelization:** Serial lead gate; no M3/M4 until accepted.

### M3 — Complete API

#### M3-T01 — Complete management catalog/detail reads

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Expose fixed catalog and coherent detail reads.
- **Requirements / ACs:** R1.1 R6.1 R7.1–2.
- **Design:** D3 D13 D14 D15 O10 O11 O12.
- **Dependencies:** M2-T06. Milestone gate rules also apply.
- **Ownership:** persistence/management reads + http/read.
- **Implementation scope:** GET capabilities/plans/plan detail/account detail/actors; sorted entries, all contract fields, tokens; one statement or short transaction per parent+entries; accounts search literal text anywhere in name or ID, ignoring ASCII case (v0.8.8), escape wildcard, trim/max200/NUL rejection, name NOCASE/id stable pagination default 20, maximum 100, fetch limit + 1; canonical safe query decimal parsing, reject unknown/duplicate params before normalization.
- **Out of scope:** No runtime creation/reassignment or full-text search.
- **Deliverables:** read service/repository/routes, contract/integration tests.
- **Acceptance:** D14 shapes/order/paging/unknown IDs correct; coherent detail snapshot, bounded query, fixed actors.
- **Verification:** Real DB + inject tests for wildcard, ASCII case, exact ID, empty search, huge offset, malformed/duplicate/unknown query, unknown details.
- **Parallelization:** Parallel M3-T02; separate routes/query modules, one app registration integrator.

#### M3-T02 — Complete history query and pagination

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Expose complete append-only history to UI and independent checker.
- **Requirements / ACs:** R6.1 R2.2 Q1.2.
- **Design:** D5 D13 D14 D17 D18 O09 O10 O11 O22 O26.
- **Dependencies:** M2-T06. Milestone gate rules also apply.
- **Ownership:** persistence/history read + http/history.
- **Implementation scope:** GET /v1/history global or paired subjectKind/subjectId, validate subject existence, exclusive positive before, limit 20/max100, newest-first ID, nextBefore only when more; map nullable before/after/reason/actor safely; no writes/history deletion; index query.
- **Out of scope:** No unbounded history endpoint or retention.
- **Deliverables:** history read route/repository, paginated contract tests.
- **Acceptance:** All committed rows including deleted entries accessible, new edits do not shift older pages; invalid filters rejected.
- **Verification:** Inject + DB tests for global/subject pagination, inserted newer change mid-pagination, gaps, exact shape, invalid filters/cursors; compare complete API with DB. Assert no history mutation route exists; unsupported update/delete methods on /v1/history return 404 or 405 without changing history.
- **Parallelization:** Parallel M3-T01; own history reads, not history writes.

#### M3-T03 — Finish conditional remove and mutation error contracts

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Complete management write interface.
- **Requirements / ACs:** R1.3–5 R4.3 R6.1–3.
- **Design:** D5 D14 D16 O09 O10 O16 O17.
- **Dependencies:** M2-T06. Milestone gate rules also apply.
- **Ownership:** http/mutation + service error mapping.
- **Implementation scope:** POST remove plan grant and override with non-null expected token and optional reason; remove restores inheritance; all status/code/details.outcome mappings; no-op, conflict currentEntry, actor/reason constraints; structural→subject→capability→OCC→domain precedence; known constraints not misclassified as conflict; unexpected errors safe. Consume M2-T02 outcome contract; map to HTTP once, not a second transaction classifier.
- **Out of scope:** No DELETE reason, automated retry or rollback endpoint.
- **Deliverables:** complete mutation routes, error contract tests.
- **Acceptance:** All D14/O17 cases, including repeated remove 409 and malformed raw body, no history for rejection/no-op; outcome unknown only when not established.
- **Verification:** inject and actual DB tests across both route kinds; assert unchanged state/history for failure.
- **Parallelization:** After read contract merge; serialize shared mutation/error code.

#### M3-T04 — Operational lifecycle, failure classification and diagnostics

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Fail closed and diagnose without leaking policy.
- **Requirements / ACs:** R6.2–3 Q1.2 Q2.2.
- **Design:** D6 D16 D17 O15 O16 O18 O21 O22.
- **Dependencies:** M3-T03. Milestone gate rules also apply.
- **Ownership:** api/main/app, error/log/health.
- **Implementation scope:** Finalize verified startup config/engine/metadata, health live/ready cheap authoritative read, poison connection not-ready until restart, safe 503 busy/unavailable vs 500 corruption/exhaustion; outcome unknown on uncertain commit/ack, rollback only when verified; receive/header 10s, keepalive5s, graceful SIGINT/SIGTERM 10s; structured safe request ID/template/method/status/duration/category/outcome, no raw URL/body/reason/actor/value, suppress success eval logging. Own untrusted-connection quarantine/readiness and extend injected factory hooks for connection-level faults. Switch shared launcher to /health/ready; retain opt-in server metric summary contract.
- **Out of scope:** No automatic retry, metrics backend, power-loss guarantee or JS preemption claim.
- **Deliverables:** runtime config/lifecycle/logs/health, test-only fault injection, focused tests.
- **Acceptance:** Correct readiness/errors and no unsafe log data; malformed data never fabricated denial; confirmed rollback vs uncertain distinguishable.
- **Verification:** Integration fault tests active rollback, uncertain connection, unavailable storage, shutdown/startup/config failures, inspect logs; actual settings probe.
- **Parallelization:** After mutation integration; sole runtime/error/log owner.

#### M3-T05 — Enforce local transport and browser safeguards

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Protect trusted local demo without overstating authentication.
- **Requirements / ACs:** supports R6.2 Q2.1–2.
- **Design:** D3 D12 D14 D17 O01 O04 O19 O20 O21.
- **Dependencies:** M3-T04. Milestone gate rules also apply.
- **Ownership:** http/security + Vite config contract. Supply allowed Host/Origin values and API-side tests; M4-T01 owns actual Vite configuration.
- **Implementation scope:** Loopback 127.0.0.1 only; exact Host allowlist 127.0.0.1/localhost configured port, reject missing/ambiguous, no trustProxy; Origin exact host in built or configured dev origin, missing allowed trusted CLI, reject null/foreign and cross-site Sec-Fetch-Site; no permissive CORS, JSON mutations only, no GET mutations; no-store all API errors, nosniff/frame-ancestors/CSP for built static; dev proxy explicit IPv4 upstream.
- **Out of scope:** No real auth/public exposure or tenant caller isolation; built CSP exercise M4.
- **Deliverables:** guards, headers, security test suite.
- **Acceptance:** Foreign/missing Host, cross-origin form/preflight/JSON, same-site other port, forwarded host and opaque Origin rejected; local CLI works.
- **Verification:** real HTTP/inject security cases incl Host/Origin, content type/body size, spoofed forwarding; inspect safe headers.
- **Parallelization:** After runtime integration; serialize HTTP hooks with T04.

#### M3-T06 — Generate OpenAPI if straightforward

- **Priority:** Conditional · **Complexity:** Small (bounded configuration, review or decision).
- **Objective:** Offer discoverable existing route contracts if inexpensive.
- **Requirements / ACs:** Q1.1 Q2.2.
- **Design:** D12 D14 D19 O03 O10 O29.
- **Dependencies:** M3-T01, M3-T02, M3-T03, M3-T05. Milestone gate rules also apply.
- **Ownership:** http/docs.
- **Implementation scope:** Generate /openapi.json from existing schemas using compatible @fastify/swagger only if accurate and low effort; review contract/error unions and local guard; document inclusion or cut.
- **Out of scope:** No handwritten duplicate spec, SDK or required Swagger UI.
- **Deliverables:** generated endpoint/tests or documented nonselection.
- **Acceptance:** If included, generated shapes correspond to tested route schemas and guard applies; otherwise record disposition.
- **Verification:** Compare generated paths/schemas with actual contracts; smoke endpoint; dependency review.
- **Parallelization:** Isolated conditional docs plugin; integrate after required routes, do not block M4.

### M4 — Admin UI

#### M4-T01 — Build UI shell and same-origin delivery

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Establish reviewer app and independent page ownership.
- **Requirements / ACs:** R7.1–3 Q2.2.
- **Design:** D12 D15 D17 O04 O12 O13 O19 O20.
- **Dependencies:** M2-T06, M0-T05. Milestone gate rules also apply.
- **Ownership:** web shell + api/static.
- **Implementation scope:** Vite React Tailwind Router plans/accounts/check routes with default redirect and direct/back navigation; simulated unauthenticated identity picker (starts on the first configured identity), accessible common states; built assets served by Fastify, SPA fallback excludes unknown API; dev proxy IPv4 and exact host; restrictive CSP with actual build. Own Vite config and proxy; install/configure Playwright and Chromium smoke infrastructure here. Shell can be built against shared schemas after M2; same-origin/CSP integration verified after M3-T05, before M4 gate. Shell/client contract handoff may precede final task verification; M4-T02 may prepare against that reviewed interface without claiming M4-T01 verified. Page tasks wait for the verified dependencies.
- **Out of scope:** No global state, component framework or real login.
- **Deliverables:** web shell, route placeholders, static plugin, build/start wiring.
- **Acceptance:** Built app served same origin, direct links/back work, unknown API 404, identity clearly labeled, CSP no build breakage.
- **Verification:** Production build/HTTP and Playwright smoke direct route, API fallback, headers and keyboard navigation.
- **Parallelization:** Serial shell/static integration; coordinate Vite/HTTP config with security owner.

#### M4-T02 — Implement typed fetch and edit recovery primitives

- **Priority:** Core · **Complexity:** Large (multiple related invariants or substantial evidence work; stage internally and verify at integration).
- **Objective:** Make page-level saves safe by construction.
- **Requirements / ACs:** R6.1–3 R7.1–3.
- **Design:** D12 D14 D15 D16 O04 O10 O13 O16.
- **Dependencies:** M4-T01. Milestone gate rules also apply.
- **Ownership:** web/api + shared editor/recovery hooks.
- **Implementation scope:** Typed fetch validate status/body sufficiently; 5s timeout; no auto retry; AbortController + sequence guard GET; capture draft token, per-row pending; typed true/int string/enum editor, explicit remove confirmation, optional reason and actor header; 409 compare draft/current and explicit rebase/create; unknown reconcile entry/history, retain uncertainty; confirmed save refresh failure distinct; accessible status.
- **Out of scope:** No browser authoritative resolver, optimistic save or mutation retry.
- **Deliverables:** fetch client, hooks/editor components, RTL focused tests. Freeze standard save-outcome type (saved, saved but refresh failed, conflict, rejected, unknown), app-level confirmed policy-changed signal carrying revision, and history-panel input/refresh contract. Test against mocks until actual APIs integrated; check/history consumers clear or label stale results and refresh after confirmed edits.
- **Acceptance:** Late GET ignored; invalid typed input blocked; unknown/malformed/timeout not shown saved; drafts retained, new intent required; no duplicate submit.
- **Verification:** RTL/unit fetch mock tests for sequence, errors, conflict/unknown/refresh failure and zero/max parsing; real behavior M4-T07.
- **Parallelization:** Serial freeze fetch/editor interfaces before page work.

#### M4-T03 — Implement plan list and grant editors

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Allow safe viewing/editing of plan capabilities.
- **Requirements / ACs:** R1.1 R4.1–2 R6.1 R7.1.
- **Design:** D2 D3 D14 D15 O04 O10 O13.
- **Dependencies:** M4-T02, M3-T01. Milestone gate rules also apply.
- **Ownership:** web/plans.
- **Implementation scope:** List plans, all catalog capabilities with grant/absence, add/update/remove per capability using shared editors/recovery; refresh authoritative entries/history on save; all grant types, no plan creation; preserve draft token.
- **Out of scope:** No impact preview, reassignment or bulk edits.
- **Deliverables:** plan pages and focused UI tests.
- **Acceptance:** Feature/numeric/enum grant shown and editable, removal distinct, conflict/recovery usable.
- **Verification:** Component tests and built app manual/Playwright scenario using shared test fixture.
- **Parallelization:** Parallel M4-T04/T05/T06; own plans directory.

#### M4-T04 — Implement account search and override editors

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Make account exceptions discoverable and editable.
- **Requirements / ACs:** R1.3–5 R4.3 R6.1 R7.2.
- **Design:** D1 D3 D14 D15 O04 O11 O13.
- **Dependencies:** M4-T02, M3-T01. Milestone gate rules also apply.
- **Ownership:** web/accounts.
- **Implementation scope:** ~250ms debounced search/pagination, text anywhere in name or ID (v0.8.8), assigned plan; list overrides and catalog choices, add/edit grant/revoke/remove to inherit; distinguish revoke from inherited denial; safe recovery and refresh.
- **Out of scope:** No account create, plan reassignment or browser policy cache.
- **Deliverables:** account pages and focused UI tests.
- **Acceptance:** Search late results ignored; grant/revoke/remove operate on selected account/capability only; typed value preserved.
- **Verification:** RTL focused tests and built app smoke for search, paging, grant/revoke/removal and draft handling.
- **Parallelization:** Parallel M4-T03/T05/T06; own accounts directory.

#### M4-T05 — Implement check entitlement and explanation view

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Present backend-authoritative point-in-time decision.
- **Requirements / ACs:** R1.2–4 R4.1–3 R5.1 R7.3.
- **Design:** D4 D6 D14 D15 O04 O13 O24.
- **Dependencies:** M4-T02, M2-T01, M3-T01. Milestone gate rules also apply.
- **Ownership:** web/check.
- **Implementation scope:** Select account and capability, explicit Check GET; show allowed/denied, typed value incl zero, underlying plan grant, override/absence, source, revision; clear/mark stale on known policy change or selection change; ignore obsolete responses, manual recheck, no-store.
- **Out of scope:** No browser resolver or continuous freshness claim.
- **Deliverables:** check page, explanation component, focused tests.
- **Acceptance:** Actual response explanation displayed completely; zero not empty; known stale and late responses not current.
- **Verification:** RTL tests for zero/denial/explanation and stale/selection races; built HTTP/UI smoke.
- **Parallelization:** Parallel M4-T03/T04/T06; own check directory.

#### M4-T06 — Implement reusable subject history panel

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Make changes visible to reviewers.
- **Requirements / ACs:** R6.1 R7.1–2.
- **Design:** D5 D14 D15 O09 O11 O13.
- **Dependencies:** M4-T02, M3-T02. Milestone gate rules also apply.
- **Ownership:** web/history.
- **Implementation scope:** Newest-first history, cursor older pages, before/after, operation, UTC labeled time, reason and simulated actor, text-safe rendering, refresh newest after confirmed save; reconcile reads labeled point-in-time; integrate panels on plan/account after page branches merge.
- **Out of scope:** No separate analytics/global history UI or HTML rendering of reason.
- **Deliverables:** history component + integration into plan/account pages.
- **Acceptance:** History shows real committed before/after including removal, pagination works, unsafe text rendered literally.
- **Verification:** RTL and real UI history checks, malicious text fixture, new edit refresh and cursor behavior.
- **Parallelization:** Build component parallel with pages; integrate page hooks only after their merges.

#### M4-T07 — Verify integrated admin workflows and recovery

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Exercise complete built app, not mocks alone.
- **Requirements / ACs:** R1.1–4 R4.1–3 R5.1 R6.1–3 R7.1–3.
- **Design:** D15 D16 D17 D18 O13 O16 O20 O28.
- **Dependencies:** M4-T03, M4-T04, M4-T05, M4-T06, M3-T05. Milestone gate rules also apply.
- **Ownership:** tests/browser.
- **Implementation scope:** Playwright Chromium initialized disposable DB, plan edit feature/numeric, account grant/revoke/remove, check complete explanation, history visibility; two-client conflict review, unknown outcome/no blind retry and saved-refresh failure, stale/out-of-order check, keyboard/status usability and CSP; use deterministic barriers or controlled interception for failures.
- **Out of scope:** No arbitrary browser matrix; later approved cut may reduce additional cases only.
- **Deliverables:** browser suite, fixtures, traces on failure, test:e2e.
- **Acceptance:** Three R7 flows plus conflict pass; extra recovery/security evidence as designed; real UI build and API integration.
- **Verification:** Run test:e2e against built app, inspect screenshots/traces and HTTP state; ensure safe teardown. Reuse shared server launcher; validate integrated API security and same-origin CSP after M3-T05.
- **Parallelization:** Serial integrated browser exercise; independent verifier.

### M5 — Core verification

#### M5-T01 — Build controlled competing-writer and failure suite

- **Priority:** Core · **Complexity:** Large (multiple related invariants or substantial evidence work; stage internally and review proportionately).
- **Objective:** Verify cases outside serialized-writer benchmark.
- **Requirements / ACs:** R2.2 R6.2–3 Q1.2.
- **Design:** D5 D6 D13 D16 D18 O08 O16 O17 O18 O26.
- **Dependencies:** M3-T05, M2-T02. Milestone gate rules also apply.
- **Ownership:** tests/concurrency and tests/failure.
- **Implementation scope:** Independent processes/connections and real HTTP barriers/IPC; same-token simultaneous update exactly one commit, loser 409 or confirmed 503; explicitly ordered stale update 409; same-key competing creates, unrelated rows no logical conflict (separate lock failure allowed), stale no-op, delete/recreate, absent cycle, immediate plan/override visibility; external lock timeout 503 not_committed; inject after history/row writes, lost ack after commit and reconcile, unavailable storage; assert final I4 union, no partial history; uncertain state allowed committed or rolled back, not partial.
- **Out of scope:** No arbitrary concurrent-writer general checker, public fault routes or power-loss claim.
- **Deliverables:** process/failure fixtures, test:concurrency, reports.
- **Acceptance:** Barrier cases pass, separate PIDs/connections proven, exact history and active state, no flakiness/sleeps as synchronization.
- **Verification:** Run focused suite repeatedly with deterministic fixtures, verify outcomes/history and logs; risk-based review of barriers and assertions. Reuse test launcher and a test-only entry point under tests/ assembling factory hooks, no production flag. Prove each fault fired at intended point and verify final policy/history/revision from separate connection/process. Preserve required competing-writer and independent-process cases; avoid repeating sequential cases unless needed to show a cross-process guarantee.
- **Parallelization:** Parallel M5-T02/T03 development after relevant M3 interfaces; separate databases, no concurrent timed runs.
- **Commit boundary:** One reviewed coherent change or staged related commits, with tests; finish only after integrated verification.

#### M5-T02 — Implement sustained HTTP workload and capture

- **Priority:** Core · **Complexity:** Large (multiple related invariants or substantial evidence work; stage internally and review proportionately).
- **Objective:** Generate valid open-loop measured evidence without coordinated omission.
- **Requirements / ACs:** R2.1–2 Q1.2.
- **Design:** D7 D18 O23 O25.
- **Dependencies:** M2-T05, M3-T03, M3-T02. Milestone gate rules also apply.
- **Ownership:** benchmarks/load.
- **Implementation scope:** Separate process, persistent bounded pool, fresh 100k DB, independently checked manifest; 10s reads warmup drain no edits; fixed 60s scheduled window initial 2,050 evaluations/s, 128 in-flight reads plus one writer, queue capacity 256, 25% balanced hot/control and 75% seeded random, 60 serialized real alternating plan/override edits rotate create/update/remove/revoke/grant; due/invocation/completion same monotonic clock + tie seq, 2s deadline from due, capture every full structured response and intended mutation/ack, drop/timeout/malformed/status/late/drain counts, actual overlap/hot/type/source coverage, CPU/RSS/event-loop/WAL/settings; verify no outside writes. Extend M2 scheduler/trace v1. Capture and independently check every warmup response and every measured-window arrival that completes during drain, as well as all writes. Exclude warmup arrivals from measured latency/throughput; include drained measured-window arrivals in latency and accounting, but not in-window throughput. No new arrivals or edits during drain. Writer stays in same harness process with process.hrtime.bigint(); actor/reason on deterministic subset of mutations, absent on rest. Reuse server launcher and opt-in server metrics, separately report client metrics.
- **Out of scope:** No closed-loop substitution, skipped work, sampled traces or per-request sync logging.
- **Deliverables:** load runner, trace schema, deterministic schedule and harness tests.
- **Acceptance:** Every scheduled arrival accounted for; trace retains all evidence; valid warmup/drain/overlap and request budgets; fail invalid runs.
- **Verification:** Unit scheduler/clock/accounting tests with synthetic late/drop fixtures; short real HTTP trace with both kinds of edits; inspect distribution and keepalive.
- **Parallelization:** May start after M3 routes merge and M2 gate; parallel UI work in M4 with independent DB. Use M2-T04 frozen trace schema; changes require lead coordination.
- **Commit boundary:** One reviewed coherent change or staged related commits, with tests; finish only after integrated verification.

#### M5-T03 — Complete independent mutation/history/state checker

- **Priority:** Core · **Complexity:** Large (multiple related invariants or substantial evidence work; stage internally and review proportionately).
- **Objective:** Verify writes against intent, not history alone.
- **Requirements / ACs:** R2.2 R6.1 Q1.2.
- **Design:** D5 D6 D13 D18 O24 O26.
- **Dependencies:** M2-T04, M3-T02. Milestone gate rules also apply.
- **Ownership:** benchmarks/checker/history + tests/reference (independent agent).
- **Implementation scope:** Read independent initial manifest and actual seed state; after quiescence traverse global paginated history API, compare IDs/content to direct read-only DB without production persistence imports; one history row per intended real edit, strictly increasing safe IDs with gaps allowed, exact operation/target/before/after/actor/reason/ack entry/revision, independently apply intended token/value changes in ack order; compare final active maps and I4 for union of active/historical keys including seed0/deleted; extend M2-T04 revision lookup/deltas without copying all accounts per edit; maintain the frozen interface for read-checker owner.
- **Out of scope:** No replay of production resolver or trusting history as ground truth.
- **Deliverables:** history/state checker, integrated revision lookup, adversarial fixtures.
- **Acceptance:** Reject omitted/extra/mismatched history, wrong mutations, ID reuse, invalid I4 and bad initial/final states even if API agrees with DB.
- **Verification:** Unit checker self-tests with forged history and mutation acknowledgements; validate against hand-built trace/API/DB fixtures before live runner integration at M5-T05; independent review of independence. Check expected actor/reason when supplied and SQL/JSON null when omitted, with adversarial cases; consume frozen trace format and independent revision lookup, not load-runner code.
- **Parallelization:** After trace schema and history API; separate checker agent; no production imports. Can overlap M4.
- **Commit boundary:** One reviewed coherent change or staged related commits, with tests; finish only after integrated verification.

#### M5-T04 — Complete every-read semantic and real-time checker

- **Priority:** Core · **Complexity:** Large (multiple related invariants or substantial evidence work; stage internally and review proportionately).
- **Objective:** Verify legal observed decisions under serialized writes.
- **Requirements / ACs:** R2.2 R1.2–5 R4.1–3 R5.1 Q1.2.
- **Design:** D6 D18 O24 O26.
- **Dependencies:** M2-T04, M1-T02. Milestone gate rules also apply.
- **Ownership:** benchmarks/checker/reads (independent review).
- **Implementation scope:** For every response check status/shape and exact accountId/capability/type/allowed/value/full explanation/revision against independent state; revision must exist; no admin metadata. Enforce lower bound latest write ack before read invocation, upper bound latest write invoked before read completion; sweep read completion/invocation events for max prior completed read revision using deterministic tie sequence; check write order/intervals; no unchecked response; explain scope of finite workload proof.
- **Out of scope:** No matching any valid historical state without timing, sample checking or generic ambiguous-writer proof.
- **Deliverables:** read checker, self-tests and trace diagnostics.
- **Acceptance:** Accept legal overlaps, reject stale/future/regressing reads, impossible mixed explanations, unknown revision, leaks, dropped/missing checks and wrong writes. For every evaluation including warmup/drain, independently construct complete expected JSON body at reported revision and require exact deep equality of key sets and JSON types; require status 200 and no-store; reject unknown clock metadata, unchecked/missing responses and ordering violations. Consume revision-state interface v1, join mutation-check result at M5-T05.
- **Verification:** Adversarial constructed traces (incl gaps/ties), mutation testing of oracle comparisons; live trace integration at M5-T05; independent reviewer checks ordering argument.
- **Parallelization:** After M2 trace/revision interface freeze; independent review; can overlap M3/M4. Integrate with M5-T03 at M5-T05.
- **Commit boundary:** One reviewed coherent change or staged related commits, with tests; finish only after integrated verification.

#### M5-T05 — Implement benchmark reporting and acceptance controls

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Make benchmark success falsifiable and reproducible.
- **Requirements / ACs:** R2.1–2 Q1.2 Q2.2.
- **Design:** D7 D18 O23 O25 O26.
- **Dependencies:** M5-T02, M5-T03, M5-T04. Milestone gate rules also apply.
- **Ownership:** benchmarks/report + CLI.
- **Implementation scope:** Compute nearest-rank p50/p95/p99 for dispatch-to-completion and due-to-completion all arrivals incl drain; achieved successful in-window/60 >=2000/s, both distributions <=5/10/20ms unless M2-approved targets; all 60 writes verified, zero incorrect/unchecked/unexpected failures, valid hot/overlap/accounting; JSON + concise report seed/config/commit/CPU/RAM/OS/runtime/driver/SQLite/query/durability/fullfsync/logging/process/HTTP-TLS/commands/scheduler/edit rates and latency/resources/WAL/checkpoint counts if observable; separate validity/correctness/performance, exit code precedence: 3 invalid evidence, then 1 correctness failure, then 2 performance miss, else 0 pass; correctness-only lower rate same fixture and checks no R2 claim.
- **Out of scope:** No pooled/cherry-picked results, fabricated auto checkpoint counts or sub10ms p99 gate.
- **Deliverables:** benchmark CLI/report, npm run benchmark, tests.
- **Acceptance:** Synthetic threshold/exit cases deterministic, missing evidence fails; correctness-only does not imply throughput pass.
- **Verification:** Unit percentiles/exit priority/boundary/drain/coverage tests and lower-rate real run; inspect output. At correctness-only rate run live HTTP capture-to-checker negative tests using test-only client interceptor: flip allowed, stale revision, added actor field, dropped response (separate cases); expect exit 1 correctness or 3 invalid evidence and matching diagnostics. Verify frozen M2 validity minima and trace schema. Exit priority: 3 invalid evidence, then 1 correctness, then 2 performance, else 0 pass.
- **Parallelization:** After checker output freeze; sole report/CLI owner.

#### M5-T06 — Measure checkpoint cost and run final sustained benchmark

- **Priority:** Core · **Complexity:** Large (multiple related invariants or substantial evidence work; stage internally and review proportionately).
- **Objective:** Produce actual acceptance evidence for final core configuration.
- **Requirements / ACs:** R2.1–2 Q1.2.
- **Design:** D7 D10 D16 D18 O15 O23 O25 O26.
- **Dependencies:** M5-T05, M5-T01, M4-T07. Milestone gate rules also apply.
- **Ownership:** benchmarks/evidence / lead.
- **Implementation scope:** Separate disposable representative accumulated WAL checkpoint experiment under HTTP reads measure synchronous checkpoint duration/event-loop/tail effect; acceptance normal auto checkpoint settings, documented controlled machine, fresh acceptance fixture, full 60s run with warmup/drain and checker; retain JSON/summary and failed attempts; verify actual build/config/commit association; if miss diagnose measured bottleneck, tune within design, rerun affected tests and whole benchmark; no target moving after final run. Reuse M2 checkpoint probe and reference machine; no concurrent heavy work.
- **Out of scope:** No CI latency SLA, power-loss claim or optional stress requirement.
- **Deliverables:** actual checkpoint report and acceptance report/raw trace path.
- **Acceptance:** All D7/O25 workload/performance gates and O26 checker pass; separate checkpoint experiment reported; no missed arrival/write/read/check; failure remains open if unresolved.
- **Verification:** Execute documented benchmark and checkpoint experiment, review report/exit code and independently audit counts/order/results; do not mark complete until actual pass.
- **Parallelization:** Serial controlled measurement; reserve machine, freeze code/config, no other heavy tasks.
- **Commit boundary:** One reviewed coherent change or staged related commits, with tests; finish only after integrated verification.

#### M5-T07 — Integrate final enforced verification and evidence index

- **Priority:** Supporting · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Ensure all non-performance gates run on same committed code.
- **Requirements / ACs:** Q1.1–2 Q2.1–3 R3.4.
- **Design:** D12 D18 D19 O05 O28 O29.
- **Dependencies:** M5-T01, M5-T04, M4-T07, M0-T04. Milestone gate rules also apply.
- **Ownership:** root verify / CI / tests documentation.
- **Implementation scope:** Wire verify exact README line, format/type/lint, unit/property/API/DB/security/process/failure/checker, build and built Chromium smoke; focused test:e2e/test:concurrency/test:coverage; Linux x64 CI same verify, pinned actions/install browser, disposable DB/ports readiness/teardown; inspect critical branch gaps not global arbitrary percent; index all claims and evidence paths/results; actual CI links, branch protection if available. Audit existing docs/EVIDENCE.md (created at M0); lead owns updates and maps each claim to command/test, artifact, actual result and commit. Verify import independence enforcement and CI run provenance.
- **Out of scope:** No noisy CI full performance target, fake results or retries masking flaky tests.
- **Deliverables:** root scripts/workflow, coverage and evidence index.
- **Acceptance:** Real CI/verify pass with negative gate tests; every applicable claim has runnable evidence or artifact inspection; unresolved coverage gaps recorded.
- **Verification:** npm run verify, test:coverage, actual CI run, inspect enforcement and evidence index; reproduce focused failing check.
- **Parallelization:** Parallel M5-T05/T06 preparation; do not execute CI/local heavy tests on benchmark machine during measurement. Root scripts one owner.

#### M5-T08 — Audit core acceptance and integrated build

- **Priority:** Supporting · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Close core verification before handoff.
- **Requirements / ACs:** R1.1–5 R2.1–2 R3.1 R4.1–3 R5.1 R6.1–3 R7.1–3 Q1.1–2 Q2.1–3.
- **Design:** D18 D19 O26 O28 O29.
- **Dependencies:** M5-T06, M5-T07. Milestone gate rules also apply.
- **Ownership:** lead / independent review.
- **Implementation scope:** Audit all functional ACs against actual evidence, independent review transaction/checker and security boundaries; clean checkout init/build/start/verify smoke using documented environment; fix defects via coherent tasks and re-run impacted checks incl benchmark if changed; distinguish design claim from verified evidence.
- **Out of scope:** No optional work until core baseline; no unverified AC marked pass.
- **Deliverables:** core AC checklist with links/SHA, review findings and clean-checkout log.
- **Acceptance:** All core functional/quality gates pass, performance evidence applies to candidate, known limitations honest; handoff artifact ACs remain M6/M8.
- **Verification:** Inspect every AC row, run clean checkout and verify, audit report configuration and commit provenance. Retain D19 clean-checkout init/build/start/verify using current scripts; defer full reviewer README walkthrough until M6-T03. Independent core audit required.
- **Parallelization:** Serial core acceptance review after evidence merge.

### M6 — Core handoff

#### M6-T01 — Complete reviewer README and reproducibility guide

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Make app independently runnable and limitations clear.
- **Requirements / ACs:** R3.3–4 Q1.1–2 Q2.2–3.
- **Design:** D9 D12 D15 D17 D18 D19 O14 O19 O22 O23 O28 O29.
- **Dependencies:** M5-T08. Milestone gate rules also apply.
- **Ownership:** README.md.
- **Implementation scope:** Exact first line, pinned prerequisites/tested environments, npm ci/db:init/build/start canonical IPv4 URL, demo walkthrough, verify/e2e/concurrency/coverage/benchmark/correctness-only commands, exit codes/reference machine, evidence/test rationale, local trust/synthetic data/no auth, no Docker, manual SQLite-safe offline backup/restore/new path/no reseed, known limits and release procedure. Link canonical D6 guarantee, D7 finalized targets, TASKS definition of done and docs/EVIDENCE.md; explain history growth/disk capacity/future retention.
- **Out of scope:** No invented OS support, production claims or deployment needed.
- **Deliverables:** README and runnable reviewer walkthrough.
- **Acceptance:** Fresh reviewer can follow exact commands; first line correct; all operational boundaries explained.
- **Verification:** Inspect README links and commands; M6-T03 executes the integrated clean-checkout README walkthrough.
- **Parallelization:** Parallel M6-T02; separate README owner.

#### M6-T02 — Finalize concise decisions and core evidence package

- **Priority:** Supporting · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Explain engineering judgment and actual results.
- **Requirements / ACs:** R3.1–2 R3.5–7 Q1.1–2 Q2.3.
- **Design:** D2 D3 D6 D7 D8 D10 D17 D18 D19 O29–O33.
- **Dependencies:** M5-T08. Milestone gate rules also apply.
- **Ownership:** DECISIONS.md / evidence index.
- **Implementation scope:** Expand draft single-plan decision, direct reads/SQLite vs alternatives, zero grant, OCC/history revisions/finite strong-consistency evidence, trusted demo, measured tradeoffs/limitations, alternatives/future improvements, actual applied cuts and optional disposition; about two pages no more; link docs/EVIDENCE.md and update result links with lead, estimate actual time from real sessions, preserve genuine agent-directed commits, optional transcripts only if user willing.
- **Out of scope:** No fabricated time/results/commit history, no full design duplicate.
- **Deliverables:** DECISIONS.md, evidence links and time summary.
- **Acceptance:** Key choices/alternatives/tradeoffs/future/exclusions covered concisely, actual evidence traceable, user can inspect history.
- **Verification:** Artifact review ~2 pages, compare facts to actual reports and Git log, validate index links.
- **Parallelization:** Parallel M6-T01; one decisions/evidence owner.

#### M6-T03 — Freeze verified core release candidate

- **Priority:** Core · **Complexity:** Small (bounded configuration, review or decision).
- **Objective:** Preserve a known-good baseline before optional work.
- **Requirements / ACs:** R3.1–7 Q2.2–3.
- **Design:** D19 O28 O29.
- **Dependencies:** M6-T01, M6-T02. Milestone gate rules also apply.
- **Ownership:** lead / Git / release evidence.
- **Implementation scope:** Run clean checkout per final README, verify and CI on candidate SHA, ensure benchmark report provenance (rerun for changes affecting measured code/config; no equivalence substitute for final M8 benchmark on exact final commit); record core baseline SHA/tag, no secrets/DB, all core evidence; record pending submission steps.
- **Out of scope:** No reviewer link sent claim or optional feature required.
- **Deliverables:** core candidate SHA and checklist, actual verification links.
- **Acceptance:** Core release-ready apart from final submission action; optional branch can be discarded without losing baseline.
- **Verification:** Clean init/build/start/verify, CI status, Git diff/status, inspect evidence and release checklist.
- **Parallelization:** Serial lead freeze after docs merge.

### M7 — Optional S3 and conditional reassessment

#### M7-T01 — Demonstrate independent-instance agreement (S3)

- **Priority:** Stretch · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Show same-host cross-instance agreement without architecture expansion.
- **Requirements / ACs:** S3.1 Q1.2.
- **Design:** D6 D8 D10 D18 O27.
- **Dependencies:** M6-T03. Milestone gate rules also apply.
- **Ownership:** tests/s3.
- **Implementation scope:** Two built API PIDs/ports/independent connections one local DB; initial 100 nonzero pairs across all types/grant/revoke/default/zero full decision/explanation/revision equal when same state; plan then override commit via one instance immediate reads both, swap writer; concurrent edits controlled/model ordering checks, count meaningful same-revision pairs and post-commit visibility; ordered same-token stale second 409, simultaneous 409 or confirmed503 loser, separate busy test; rerun affected core checks.
- **Out of scope:** No multi-host claim or schema expansion; core concurrency tests not a substitute for S3.
- **Deliverables:** test:s3 and actual report.
- **Acceptance:** Same-state pairs non-vacuous, both directions post-commit visibility, full evidence passes; otherwise decline S3.
- **Verification:** Run test:s3 real PIDs, compare results/counts/history, rerun affected core verify; inspect report. Reuse shared server launcher.
- **Parallelization:** Isolated optional branch after core freeze; no competing performance runs.

#### M7-T02 — Reassess outage stretch independently (S2)

- **Disposition:** Deferred (owner, 14 December 2026): S2 was not chosen when the optional work was picked. No design was approved and S2 is not claimed.
- **Priority:** Conditional · **Complexity:** Small (bounded configuration, review or decision).
- **Objective:** Decide whether outage tolerance is worth additional risk.
- **Requirements / ACs:** S2.1.
- **Design:** D8 D10 D19 O30.
- **Dependencies:** M7-T01. Milestone gate rules also apply.
- **Ownership:** lead / design decision.
- **Implementation scope:** After S3 is verified or explicitly cut with rationale, assess actual time/evidence; if interested specify meaningful management or storage outage, duration/latency and test; storage degraded guarantee max staleness/cutoff/freshness since verification vs change, grants/revokes, no writes, cold start, ambiguous commit/reconcile and cross-instance coordination; get approval for new guarantee.
- **Out of scope:** No snapshot implementation or arbitrary cutoff now; independent of B1.
- **Deliverables:** decision proposal or documented cut.
- **Acceptance:** Explicit go with approved updated design or defer; no S2 claim. M7-T01 dependency means recorded Verified or Cut disposition (not a failed or pending S3); owner may stop optional work altogether.
- **Verification:** Review scenario against D8 and canonical S2 AC; record disposition.
- **Parallelization:** Parallel M7-T03 after S3 disposition; independent go/no-go.

#### M7-T03 — Reassess cloud bonus independently (B1)

- **Priority:** Conditional · **Complexity:** Small (bounded configuration, review or decision).
- **Objective:** Determine whether deployment justifies cost and security scope.
- **Requirements / ACs:** B1.1.
- **Design:** D8 D17 D19 O32.
- **Dependencies:** M7-T01. Milestone gate rules also apply.
- **Ownership:** lead / design decision.
- **Implementation scope:** Assess independently of S2, actual time and cost; if pursuing specify provider/IaC, storage suitability, authn/authz/tenant scoping/trusted attribution/TLS/CSRF/rate limits and tests; get owner approval before costs or external exposure.
- **Out of scope:** No exposing trusted local app by port forwarding, no provider chosen here.
- **Deliverables:** decision proposal or documented cut.
- **Acceptance:** Explicit approved deployment design or defer; no B1 claim. M7-T01 dependency means recorded Verified or Cut disposition (not a failed or pending S3); owner may stop optional work altogether.
- **Verification:** Inspect reproducibility/security/cost proposal and record decision.
- **Parallelization:** Parallel M7-T02; no shared dependency on S2.

#### M7-T04 — Implement and verify approved outage design (S2)

- **Disposition:** Deferred with M7-T02 (owner, 14 December 2026): nothing was built.
- **Priority:** Conditional · **Complexity:** Large (multiple related invariants or substantial evidence work; stage internally and review proportionately).
- **Objective:** Deliver optional outage behavior only after decision.
- **Requirements / ACs:** S2.1 Q1.2.
- **Design:** D8 D10 D19 O30.
- **Dependencies:** M7-T02. Milestone gate rules also apply.
- **Ownership:** new approved scope only.
- **Implementation scope:** Blocked until approved design and task decomposition; implement approved outage mechanism and runnable sustained availability/latency test, safety cutoff/freshness/revocation/reconcile/cold-start/ambiguous-commit checks as relevant; rerun affected core/S3 checks.
- **Out of scope:** No implied snapshot commitment or indefinite stale grants.
- **Deliverables:** approved implementation tasks, actual outage report.
- **Acceptance:** Approved guarantee and S2 AC pass or no claim; core baseline preserved.
- **Verification:** Run approved scenario and regression tests, inspect freshness and latency accounting.
- **Parallelization:** Only after approval; parallel B1 only if revised design has disjoint ownership and integration plan.
- **Commit boundary:** One reviewed coherent change or staged related commits, with tests; finish only after integrated verification.

#### M7-T05 — Implement and verify approved cloud deployment (B1)

- **Approved form (owner, 14 December 2026):** one private AWS server set up with Terraform, open only to SSH from one address, the application bound to loopback and reached by SSH tunnel; synthetic data only. Nothing is publicly exposed, so the sign-in, tenant scoping, TLS, CSRF and rate-limit work below is not part of this form; the checks are on what is closed and what the tunnel reaches.
- **Priority:** Conditional · **Complexity:** Large (multiple related invariants or substantial evidence work; stage internally and review proportionately).
- **Objective:** Deliver reproducible secure optional deployment.
- **Requirements / ACs:** B1.1 Q1.2.
- **Design:** D17 D19 O32.
- **Dependencies:** M7-T03. Milestone gate rules also apply.
- **Ownership:** new approved scope only.
- **Implementation scope:** Blocked until approved design and decomposed tasks; provision via IaC from nothing, secure externally accessible app, test trusted attribution/tenant scoping/TLS/CSRF/rate limits, document teardown/cost and actual deployment evidence; rerun impacted core checks.
- **Out of scope:** No provider/architecture invented; no real data by default.
- **Deliverables:** approved implementation tasks, IaC, deployment evidence.
- **Acceptance:** Actual reproducible cloud service and security tests pass or no claim.
- **Verification:** Deploy from clean environment using IaC, verify service/security and teardown, record actual results.
- **Parallelization:** Only after approval; parallel S2 only with explicit coordination on storage/security.
- **Commit boundary:** One reviewed coherent change or staged related commits, with tests; finish only after integrated verification.

### M8 — Final release

#### M8-T01 — Verify final committed release and scope disposition

- **Priority:** Core · **Complexity:** Medium (one focused module or integration with targeted tests).
- **Objective:** Ensure submitted state is the verified state.
- **Requirements / ACs:** R3.1–7 Q1.1–2 Q2.1–3.
- **Design:** D8 D18 D19 O28 O29 O30–O33.
- **Dependencies:** M6-T03. Milestone gate rules also apply.
- **Ownership:** lead / release.
- **Implementation scope:** Before final run integrate only completed verified selected optional tasks or discard them; if M7 skipped record cuts; rerun final clean checkout verify/CI and final benchmark on final commit/config as required by D19, re-run optional evidence if claimed; ensure README/DECISIONS/evidence accurate, actual time updated, no secrets/runtime DB, all ACs audited; tag submission-v1 or v1.0.0 after pass. Review pinned dependency advisories and patched Node/embedded SQLite versions before release; README links D6/D7 and definition of done. Freeze final commit, run benchmark against that exact commit/config, then tag verified SHA; do not modify it afterward without re-verification.
- **Out of scope:** No optional task hard dependency, no unverified stretch claims.
- **Deliverables:** final commit SHA/tag, benchmark/CI/evidence links, final checklist.
- **Acceptance:** Final submitted commit identifiable and verified; optional claims backed by passing evidence; no unresolved blockers.
- **Verification:** Clean checkout init/build/start/verify, actual benchmark and CI on final state, optional tests as selected, inspect Git/tag/docs.
- **Parallelization:** Serial release integrator; selected optional work must be finished or excluded before run.

#### M8-T02 — Prepare reviewer access and submit repository link

- **Priority:** Core · **Complexity:** Small (bounded configuration, review or decision).
- **Objective:** Complete actual handoff.
- **Requirements / ACs:** R3.5–8 Q2.2.
- **Design:** D19 O29.
- **Dependencies:** M8-T01. Milestone gate rules also apply.
- **Ownership:** owner / submission.
- **Implementation scope:** Confirm reviewer can access repo and commit history, README/DECISIONS/evidence; include actual approximate time and release SHA, send link through owner-approved channel; ask only for non-resolvable access/destination or optional transcript consent; do not claim sent without confirmation.
- **Out of scope:** No private transcript sharing without consent or fabricated reviewer receipt.
- **Deliverables:** repository link, access verification and actual submission record.
- **Acceptance:** Repository link actually sent, access/history confirmed; time reported, optional transcripts only if willingly shared. Owner confirms reviewer access to private repository, history and CI runs; actual link sent. No agent changes visibility/access.
- **Verification:** Inspect reviewer access, repository files/tag and sent message or owner confirmation.
- **Parallelization:** Serial owner submission after final tag.

## 5. Execution plan and agent batches

Each batch is a suggested scheduling unit, not a new requirement. The human owner/lead owns verification and milestone decisions, material changes, merges and shared records; may delegate authorized integration/editor mechanics. Serialize contract changes and root scripts/lockfile. Use isolated branches/worktrees and disposable database paths; do not run timed measurements alongside other compute-heavy work. Before delegating, provide the task ID, referenced design sections, allowed files/module boundary, dependency commit and acceptance checks. Agents return AGENTS.md §7 handoff, including changed files, actual commands/results, limitations and decision proposals. Short pre-edit plans for high-risk/Large tasks may be reviewed at dispatch; routine in-design choices do not require approval. Integrate and review before releasing dependent work. Do not require a particular agent platform.

| Batch | Workstreams | Integration / independent review |
|---|---|---|
| 0A | T01 then T02 in M0 | Lead sets authority and pins workspace. |
| 0B | M0-T03 native probe; T04 tooling; T05 shared contracts | Manifest changes serialized; freeze shared exports, run M0 gate. |
| 1A | M1-T01 resolver, T02 independent model, T04 schema in parallel | Review independence; T03 after resolver/model, T05 after schema/model/resolver. |
| 1B | M1-T05 fixture/manifest, then T06 initialization and T07 query in parallel | Review no-clobber init and snapshot SQL; M1 gate. |
| 2A | M2-T01 minimal HTTP and T02 transaction in parallel; T03 integrates | Separate reviewer checks rollback, token/ID rules and raw parser protections. |
| 2B | M2-T04 checker prototype and T05 measured feasibility | Distinct DBs; timed run alone; lead reviews independent evidence and signs M2-T06 before M3. |
| 3A | M3-T01 reads, T02 history and T03 mutations in parallel after M2 | One route-registration integrator; no competing edits to shared schemas. |
| 3B | M3-T04 runtime/errors, then T05 security; conditional T06 separately | Review unknown-outcome handling, logs and origin guards; M3 gate. |
| 4A | M4-T01 shell then T02 fetch/recovery contracts (may overlap M3 after M2) | Freeze shared client interfaces before page owners begin. |
| 4B | M4-T03 plans, T04 accounts, T05 check, T06 history | Merge page modules and connect history; T07 real browser workflows. |
| 4/5 | After M2, M5-T04 read/order oracle against frozen model/trace; M5-T03 write/state oracle after M3-T02; M5-T02 workload after its M3 contracts; M5-T01 process/fault tests after security; join T02/T03/T04 in T05 report | May overlap M4 without editing UI; verify trace schema first, independently review checker and adversarial trace tests. M5-T07 can prepare CI after its dependencies. |
| 5 | M5-T06 controlled benchmark; T07 final quality integration; T08 audit | No concurrent timed runs; rerun affected checks after integration. |
| 6 | M6-T01 README and T02 decision/evidence package, then T03 freeze | Lead reproduces clean-checkout walkthrough; verified core baseline. |
| 7 | Optional M7-T01; after verified or cut disposition, T02/T03 independent assessments; T04/T05 only after approved scope | Keep core baseline recoverable; reverify affected evidence; cut unfinished optional work. |
| 8 | M8-T01 final verification/release, then T02 submission | Lead checks actual commit, access, scope claims and user-approved handoff. |

## 6. Milestone completion gates

All listed tasks must be verified unless explicitly conditional or optional. A gate failure blocks advancement, except for preparatory parallel work explicitly allowed above that does not depend on the failed guarantee. Record actual command, environment, commit, evidence artifact and reviewer/decision in docs/EVIDENCE.md. A passing checkpoint is not a claim of final release readiness.

| Gate | Required tasks | Passing verification and deliverables | Permitted limitations / blocking conditions |
|---|---|---|---|
| M0 | M0-T01–T05 | Source authority and exact README first line; genuine Git history; pinned install, native SQLite patch/features, raw integer parsing capability, shared schemas, enforced quality skeleton, private CI run or explicitly pending hosting; record actual runtime/dependency/security findings and tested OS/arch. | No app behavior required yet. Block on unsafe engine, incompatible native install, unverified required parser protections, broken scripts or contract ambiguity. Explicitly report unavailable macOS verification per O28, not a fictitious pass. |
| M1 | M1-T01–T07 | Unit/property/independent reference tests; real DB constraints/triggers, no-clobber init, deterministic seed counts, safe integer round trips, I1–I6 as applicable, indexed coherent read and baseline revision; record query plans and seed identity. | No HTTP/UI or throughput claim yet. Block on invariant failure, silent reset/reseed, or oracle dependence on production rules. |
| M2 | M2-T01–T06 | Real HTTP representative evaluation and both edit types; token/atomic/history behavior; trace checker proof and adversarial detection; early measurements of query depth, throughput/latency, event-loop delay, lock waits, commit/checkpoint behavior; documented retain/reassess decision and fixed targets for final verification. | Exploratory measurements are not R2 acceptance. Block M3/M4 on unsupported guarantees, infeasible checker, unresolved performance bottleneck requiring material change or unsafe durability change. Do not silently lower targets; obtain owner approval of material changes, record before final run. |
| M3 | M3-T01–T05; T06 only if selected | Complete D14 routes; contract/API, validation, no-store, concurrency/failure and security tests, safe diagnostics, operational errors and recovery classification; record settings, error cases and optional OpenAPI disposition. | Only M4 shell/client preparation may overlap; no external authentication/deployment; comprehensive independent-process suite finalized M5. Block on partial mutation, unsafe validation, misleading outcome classification, missing required route or security boundary. |
| M4 | M4-T01–T07 | Built same-origin UI; Playwright required workflows and conflict recovery; typed client, plan/account/history/check views and explanation; record any approved UI/browser scope cuts and replacement evidence. | Local synthetic demo; no unapproved real-time collaboration. Block if required R7 workflow unusable, drafts lost on failure, false save success, blind retry, or stale results misrepresented. |
| M5 | M5-T01–T08 | Full controlled process/fault/security/browser/unit/property/API/DB tests, coverage review, actual CI, clean checkout; 60 s acceptance benchmark and independent every-response/mutation/state/order checks; all canonical behavioral AC evidence indexed, actual environment/workload/results and frozen targets recorded. | Optional claims not required; no unverified correctness or latency claims. Any invalid workload, unchecked response, wrong decision, explanation, mutation, ordering, unexpected failure or unmet approved performance target blocks release-ready core; diagnose then rerun. |
| M6 | M6-T01–T03 | Reviewer README, concise DECISIONS, actual evidence and approximate time, clean checkout instructions and identifiable verified core commit; all core acceptance evidence except actual final submission/access steps. | Repository link need not yet be sent. Block optional work until core verified and baseline recoverable. |
| M7 | If skipped, record disposition; if attempted, M7-T01 before T02/T03; T04/T05 only if approved | S3 full same-state comparison plus post-commit/concurrent evidence, independent PIDs/connections; if selected, S2/B1 separately approved and verified with their own runnable evidence; rerun affected core tests. | Entire milestone optional. Failure means fix or exclude the failed optional work and claim, not delay verified core indefinitely. Never treat an assessment as stretch completion. |
| M8 | M8-T01–T02 | Final commit clean checkout/init/build/start/verify, actual passing CI and benchmark evidence for submitted commit/config, tag/commit, reviewed optional claims and cuts, actual time, access and sent link confirmed. | No known unresolved core blockers for release-ready status; no claimed submission before actual send. If unsuccessful, explicitly report remaining gaps. |

## 7. Requirements traceability matrix

AC numbers below follow the order in canonical `REQUIREMENTS.md`; they are local shorthand, not new requirement identifiers. Each row is **pending** until its evidence is actually executed/inspected and attached. The test descriptions specify evidence intent; filenames can be chosen within the owning task. M5-T08 audits core behavior and M8-T01 rechecks final release; M8-T02 completes actual submission.

| Requirement / AC | Acceptance criterion (concise mapping) | Implementation tasks | Required evidence / verification owner |
|---|---|---|---|
| R1.1 | Plans contain sets of features/limits | M1-T04/T05, M2-T02/T03, M3-T01/T03, M4-T03 | DB sparse multi-grant fixture and API/plan browser edit/read tests (M4-T07). |
| R1.2 | Inherited plan grant allowed with plan explanation | M1-T01/T03, M2-T01 | Resolver unit/property, evaluation API contract, every-read oracle M5-T04/T06. |
| R1.3 | Override grants capability absent from plan | M1-T01/T03, M2-T02/T03 | Independent resolver example, mutation/eval API, sustained oracle. |
| R1.4 | Override revokes plan grant | M1-T01/T03, M2-T02/T03 | Resolver unit/property, mutation/eval API, browser override and sustained oracle. |
| R1.5 | Override isolated to account and capability | M1-T03/T07, M2-T02/T03 | Multi-account shared-plan property/API checks, unaffected control reads in M5-T02/T04. |
| R2.1 | Reproducible throughput/latency and measured setup meets targets | M2-T05/T06, M5-T02/T05/T06, M6-T01 | Saved real HTTP 100k acceptance report, frozen thresholds, counts, both latency distributions and reproducible command/setup. |
| R2.2 | Every decision/explanation checked during plan and override edits | M1-T02, M2-T04, M5-T02/T03/T04/T05/T06 | All trace records independently checked, mutations/history/final state reconciled, legal real-time ordering and full explanations; no sampling. |
| R3.1 | Application meets R1/R2/R4–R7 | M5-T08, M6-T03, M8-T01 | All behavioral AC rows pass on applicable final commit/config. |
| R3.2 | DECISIONS about two pages max; choices, rejected alternatives, trade-offs, future work, exclusions | M6-T02, M8-T01 | Inspect final concise document and actual measured trade-offs/cuts. |
| R3.3 | README sufficient to run | M6-T01/T03, M8-T01 | Independent clean-checkout reproduction. |
| R3.4 | README first line exactly `reqs not read` | M0-T01/T04, M5-T07, M8-T01 | Automated exact first-line check in verify/CI. |
| R3.5 | Reviewer can access commit history | M0-T01, M8-T02 | Actual Git log and reviewer access confirmed. |
| R3.6 | Actual approximate time spent | M0-T01, M6-T02, M8-T01/T02 | Inspect real-session estimate in handoff docs/submission. |
| R3.7 | History shows agent direction; optional prompts/transcripts by consent | All genuine task commits, M0-T01, M6-T02, M8-T02 | Inspect descriptive real commits, record actual workflow; optional sharing consent only. |
| R3.8 | Repository link including required docs sent | M8-T02 | Actual sent link and reviewer access confirmed. |
| R4.1 | Numeric plan grant returned | M1-T01/T04/T07, M2-T01 | Zero/max round trip, numeric plan decision API test. |
| R4.2 | Tiered plan grant returned | M1-T01/T04/T07, M2-T01 | Enum plan decision API test, exact membership. |
| R4.3 | Overrides on typed and yes/no grants with values/explanation | M1-T01/T03, M2-T02/T03, M4-T04 | All grant types and revoke/remove API tests; oracle verifies typed values. |
| R5.1 | With/without override: allowed, plan, override if present, determining source | M1-T01/T07, M2-T01, M4-T05 | Full serialized response assertions for plan/override/default; independent oracle and UI check. |
| R6.1 | Plan and override edits apply; user sees changes | M2-T02/T03, M3-T02/T03, M4-T03/T04/T06 | Mutation/history before-after and token assertions; browser history evidence. |
| R6.2 | Invalid edits rejected, policy unchanged | M0-T05, M1-T01/T04, M2-T02/T03, M3-T03/T05 | Structural/domain/DB negative tests, unchanged policy, history and revision. |
| R6.3 | Unsuccessful edit leaves no partial policy | M2-T02, M3-T04, M5-T01 | Controlled process/failure injection; exact atomic commit/rollback and unknown-outcome reconciliation. |
| R7.1 | View/edit plan grants | M4-T03/T07 | Real built-app Playwright plan workflow. |
| R7.2 | View/edit account overrides | M4-T04/T07 | Real built-app Playwright account search and grant/revoke/remove workflow. |
| R7.3 | Select account/capability and see decision/explanation | M4-T05/T07 | Real built-app Playwright check workflow. |
| Q1.1 | Tests findable; coverage/strategy explained | M5-T07/T08, M6-T01 | Evidence index, test rationale, runnable commands and critical branch coverage inspection. |
| Q1.2 | Non-inspectable claims backed by runnable evidence | M1-T03, M5-T01–T08, M6-T02, M8-T01 | Property, benchmark, process/fault, security/browser suites and actual saved results; optional claims separately verified. |
| Q2.1 | Enforced consistent quality | M0-T04, M5-T07, M8-T01 | Root verify and actual CI failure/pass enforcement, pinned install and final green run. |
| Q2.2 | Another engineer can pick up/run/verify/release | M0-T01/T02, M6-T01/T03, M8-T01 | Clean checkout init/build/start/verify/release walkthrough; real tested environment. |
| Q2.3 | Done means completed, verified, release-ready | M0-T01, M5-T08, M6-T03, M8-T01 | Inspect this tracker/D19 definition, final release checklist and actual evidence. |
| S1.1 | Limited-period grant expires | Deferred (O31) | Not claimed; if approved, time-boundary tests. |
| S1.2 | Future override starts on time | Deferred (O31) | Not claimed; if approved, scheduled start tests. |
| S1.3 | Correct entitlement at arbitrary point in time | Deferred (O31) | Not claimed; if approved, explicit historical semantics and runnable history tests. |
| S2.1 | Outage evaluation continues and meets documented latency | M7-T02/T04 (conditional) | Approved outage duration/safety/latency scenario and runnable result; not core. |
| S3.1 | Independent instances resolve identically under design conditions | M7-T01 (optional) | Actual two-process same-state, post-commit and concurrent tests; non-vacuous equality counts. |
| B1.1 | Cloud deployment with reproducible IaC | M7-T03/T05 (conditional) | Actual clean deployment from nothing and security evidence. |

### Additional design guarantees and behavioral evidence

These are selected design guarantees, not additional Solovis requirements. Keep test names and actual evidence paths in M5-T07's evidence index. Do not count a broad AC pass as proof of every detail.

| Design claim | Planned evidence |
|---|---|
| D1–D4: redundant overrides, default deny, removal inherits current plan, zero, exact enum, unknown IDs distinct from denial | M1-T01/T03/T07 and M2-T01/T03 contract tests; M4-T05 explanation and M5-T04 independent checks. |
| D5/D13 I1–I4: FK, uniqueness, valid values, nonreused committed IDs, seed zero, no-op/token rules, absent-entry semantics, immutable history | M1-T04/T05, M2-T02/T03, M3-T03, M5-T01/T03; direct SQLite, rollback and union-of-active/history-key checks. |
| D6/D10 I5–I6: coherent snapshot and pure total resolver, no mutable cache, linearizability under stated workload | M1-T03/T07, M2-T04/T05, M5-T01/T04/T06; snapshot/ordering adversarial tests and real mixed-load oracle. |
| D12/D13 raw numeric wire tokens, no coercion, poisoning rejection, exact integer round trip | M0-T02/T05, M1-T04/T07, M2-T03, M3-T03 strict contract negatives. |
| D14 list/query/pagination, error precedence, no-store, exposure boundary, serialized response validation | M2-T01/T03, M3-T01/T02/T03/T05; API integration checks incl duplicate query, reasons/actors excluded from evaluation. |
| D15 initialization publication and no replacement, lifecycle and static UI routing | M1-T06, M3-T04, M4-T01/T07, M6-T03 clean checkout. |
| D16 confirmed rollback vs unknown outcome, connection quarantine, timeout/contention, no blind retries | M2-T02, M3-T03/T04, M4-T02/T07, M5-T01; injection and real process evidence. |
| D17 local-only security, bounded lists/requests, logs, operational readiness, backup/checkpoint | M3-T01/T02/T04/T05, M5-T01/T06, M6-T01; local HTTP security tests, maintenance instructions, controlled checkpoint measurements. |
| D18 O23–O26 complete workload/accounting, independent mutation/state/explanation and ordering | M2-T04/T05, M5-T02–T06; checker adversarial tests, actual raw trace and report, all arrivals accounted. |
| D18 O28 quality gates and genuine environment results | M0-T03/T04, M5-T07/T08, M8-T01; real CI/build/browser/checks and coverage review. |
| D19 actual release, no manufactured history/claims, optional scope disposition | M0-T01, M6-T01–T03, M8-T01/T02; artifacts, Git inspection and actual handoff. |

## 8. Risk and contingency register

| Risk | Investigation / verification | Contingency and escalation |
|---|---|---|
| Native driver/runtime incompatibility or WAL-reset vulnerability | M0-T02/T03 | Select a supported compatible patch in agreed stack; if unavailable, evaluate node:sqlite fallback with documented decision, not dual drivers. Stop on unsafe engine. |
| Lossy numeric parsing or malicious JSON keys | M0-T02/T05, M2-T03 | Confirm source-aware parser and retained poisoning defense; vetted equivalent only if needed. Fail startup if required protections unavailable. |
| Initialization races, partial files or silent seed replacement | M1-T06 | Reproduce real filesystem failure/race; fix atomic publication before serving, never reset automatically. |
| Slow indexed read or history MAX at depth | M1-T07, M2-T05 | Measure query plan/latency; optimize shape/prepared statements/indexes first, no speculative cache. |
| FULL sync commits/checkpoints or synchronous lock waits stall event loop | M2-T05/T06, M5-T06 | Measure separately, tune bounded waits/query/transaction duration/checkpoint only with evidence; do not silently weaken durability; escalate architecture/target change. |
| False acceptance from invalid open-loop workload, drops or coordinated omission | M2-T05, M5-T02/T05/T06 | Track scheduled versus dispatched/completed and late arrivals, bounded queues and both distributions; invalidate failed harness run, not hide failures. |
| Oracle shares production bug, ignores mutation correctness or real-time contradictions | M1-T02, M2-T04, M5-T03/T04 | Separate owner/code; intentionally corrupt traces, test impossible schedules and missing records; block release if checker incomplete. |
| ABA stale tokens, rollback failure, ambiguous commit | M2-T02, M3-T03/T04, M5-T01/T03 | Test competing writers and delete/recreate; preserve monotonic committed IDs; reconcile authoritative history; quarantine untrusted connection; no retry on ambiguity. |
| Browser stale state or false successful edit | M4-T02/T07 | Separate confirmed success/refresh failure from unknown and conflict; preserve drafts, re-read and review; never blind retry. |
| Local demo exposed externally or actor confused with authentication | M3-T05, M6-T01 | Loopback, Host/Origin and strict JSON safeguards; synthetic data and visible unauthenticated labels; external exposure requires approved auth/security design. |
| Scope expansion delays core verification | M2-T06, M5-T08, M6-T03, M7 | Apply approved reductions in order, preserve core baseline; stop optional branch if it threatens delivery. |
| Reviewer cannot reproduce or access exact release | M6-T03, M8-T01/T02 | Independent clean checkout, saved evidence, confirm access and actual sent link; report unresolved handoff rather than claim done. |

**Escalation rule:** Routine implementation and measured tuning inside D1–D19 need no owner decision. Stop and seek owner input for material architecture/consistency/durability/target/scope/cost changes or non-resolvable submission/access choices. Record rejected alternatives and actual evidence in DECISIONS; do not rewrite canonical design or requirements without explicit amendment authority. No material planning blocker identified from supplied documents; M0 compatibility and M2 feasibility are intentionally unresolved until execution.

## 9. Approved scope reduction mapping

Only the human owner may approve additional D19 cuts, in sequence and as actual remaining time requires; agents may propose cuts with evidence. Do not invent a budget. Record actual cuts in DECISIONS and preserve all canonical evidence. No cuts beyond item 1 are applied by this plan.

| Order | Approved reduction | Impacted tasks | Non-negotiable remainder |
|---|---|---|---|
| 1 (already applied) | Drop secondary 500-account acceptance/illustrative benchmark | M1-T05, M2-T05, M5-T02/T06 | Exploratory small fixtures remain allowed; only 100k acceptance workload. |
| 2 | Reduce outcome-unknown UI to one refreshed state | M4-T02/T03/T04/T07 | Actual refresh before label, refresh failure distinguished, no blind retry, server classification unchanged. |
| 3 | Drop additional Sec-Fetch-Site check | M3-T05, M5-T07 | Retain Host, Origin, strict JSON, no permissive CORS and corresponding security tests. |
| 4 | Drop optional OpenAPI | M3-T06 | Shared schema contracts and actual response/API verification remain. |
| 5 | Reduce browser matrix to three R7 flows and conflict review | M4-T07, M5-T07/T08 | Keep every AC and additional guarantee supported through other suitable tests/demos, real Chromium smoke. |

Never cut the independent checker, zero-incorrect-decisions guarantee, complete request accounting, atomicity, or canonical AC evidence. If performance cannot meet documented targets, use M2 escalation rather than silently redefine success. Do not cut S3 verification if claiming S3; simply omit the optional claim and work if needed.

## 10. Conditional and optional backlog

- **M3-T06 (conditional):** OpenAPI generated only when straightforward and accurate; never a dependency of core.
- **M7-T01 (optional preferred stretch):** S3 after M6 core freeze; no new service/database architecture. Skip if resources do not permit; record disposition.
- **M7-T02/T04 (conditional):** S2 reassessment only after S3 is verified or explicitly cut with rationale; if chosen, approve concrete outage duration, freshness/safety boundary, cutoff, degraded response/latency semantics and verification before decomposition. No core snapshot work.
- **M7-T03/T05 (conditional):** B1 independently after S3 is verified or explicitly cut with rationale; approve secure architecture, infrastructure cost and reproducible IaC plan before implementation. Not dependent on S2.
- **S1/O31 (deferred, no implementation task):** only reopen with explicit approval of time/overlap/precedence and historical query semantics; add stable tasks and tests then. No temporal fields now.
- **O33 impact preview (deferred enhancement, no task):** not an agreed feature. Reassess only after required workflows if meaningful; no new feature by default.
- Other deferred designs: multiple-plan composition, external IAM, account/catalog changes, bulk edits, billing/metering, mutable caches, distributed infrastructure, automatic rollback and arbitrary value expressions. Do not create preparatory abstractions for them.

For M7-T02/T03 only, a recorded Cut of M7-T01 satisfies the disposition dependency; no other Cut substitutes for a verified required prerequisite. If a conditional task is not selected, mark Deferred/Cut with rationale, not Verified. If a stretch is attempted but fails, preserve or restore the verified core state, record limitations and omit unsupported claims. Assessment tasks may be completed with a decision not to pursue; that does not satisfy the optional AC.

## 11. Definition of done and tracker maintenance

**Task done:** prerequisites verified; bounded implementation conforms to named requirement/design; deliverables present; relevant tests executed with actual results and failure gaps resolved; interfaces reviewed if shared; coherent real commit(s) available; record evidence command/path, commit SHA, actual status, reviewer where applicable, any limitations and significant decision. Only the human owner/lead approves Verified after integrated evidence and required review, individually or in batches; agents report Ready for verification. A designated tracker editor records approved status in the single index and maintains docs/EVIDENCE.md. Blocked/Deferred/Cut is not a verified checkmark. Verified evidence must be reproducible outside the implementing session: lead reruns applicable integrated checks or confirms a passing CI run for the commit; controlled benchmark/compatibility/clean-checkout evidence is independently inspected or reproduced as appropriate. Local checks may establish early verification; actual CI remains mandatory by M5 and release. Independent review is required at M2-T02, M2-T06, M5-T03, M5-T04 and M5-T08; other review is risk-based, not a blanket approval gate. Agents must not self-certify Verified or unexecuted tests.

**Milestone done:** human owner/lead approves gate after review of required tasks verified, gate evidence independently inspectable, accepted limitations stated, integration/quality checks actually passed, decisions and measurements recorded. An early spike or scaffold gate is only an implementation checkpoint; M2 feasibility does not constitute R2 compliance.

**Core completed:** required behavior and usable UI implemented, no known core acceptance blockers, deliberate exclusions documented. **Core verified:** every applicable behavioral AC and design claim supported by actual passing runnable evidence or appropriate inspection; full mixed-load checker/benchmark and quality/CI pass, actual results indexed; no unverified optional claims. **Release-ready:** final clean checkout follows README for init/build/start/verify, dependencies pinned, no secrets/runtime DB, final commit/config identified with actual benchmark and CI results, documents correct including exact README first line and actual approximate time. **Submitted:** reviewer access and link send actually confirmed (R3.5/R3.8). These are distinct states; do not imply a later state from an earlier gate.

**Planning audit (v1.2):** all 49 task IDs unique; task index and detail IDs agree; direct dependency graph checked acyclic and all dependency IDs resolve; required work has no dependency on optional work. All 36 canonical ACs (including six optional/bonus ACs) have explicit traceability or deferred disposition; design guarantees have separate evidence mapping. M2 gate precedes substantial UI, M4 shell and M5 preparatory overlap limited to stable contracts after M2, final run joins UI/process/checker evidence, and M8 does not require M7. Proposed module paths, task size and batching are planning choices rather than new architecture. Agent-guidance review reconciled against v1.1; task IDs, dependencies, requirements and design unchanged in v1.2. No implementation, repository inspection, test or benchmark is claimed. The audit validates the plan's structure and source alignment, not future implementation correctness.
