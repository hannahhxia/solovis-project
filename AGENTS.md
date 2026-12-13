# AGENTS.md — Solovis Entitlements Service

Standing repository-wide instructions. Read this file at session start; retrieve task-specific context selectively. This guide governs execution, not product requirements or architecture.

## 1. Authority and autonomy

- Repository-root precedence: `REQUIREMENTS.md` (sole requirements/AC authority) → `TECHNICAL_DESIGN.md` (selected architecture, contracts, guarantees, approved amendments) → `TASKS.md` (execution, dependencies, gates and status) → supporting guidance. `DECISIONS.md` records rationale, not independent authority to change requirements/design. Follow current committed versions.
- A disagreement is material if it changes behavior, scope, guarantees, contracts, targets, evidence or security. Stop affected work, quote conflicting passages and escalate to the human owner; otherwise follow higher authority and note the discrepancy. Search task, D and O identifiers rather than loading entire documents for small tasks.
- Make routine implementation choices autonomously. Escalate material contradictions, infeasibility, scope/architecture/contract/consistency/durability/security changes, acceptance targets or methods, cost, and release/access/publication decisions. Present evidence, options, trade-offs and recommendation. Continue only unaffected authorized work.
- Do not change requirements/design or apply scope cuts yourself. Propose D19 cuts to the owner, who decides and records them. Optional work requires its gate and explicit selection. Do not build speculative features.

## 2. Execute and resume bounded work

1. Inspect `git status`, assignment, base commit, ownership, task acceptance criteria, relevant design and existing code. A prerequisite must be Verified, with its required code and evidence present on the base branch (except explicit disposition/preparation rules in TASKS). Report missing prerequisites; do not bypass gates.
2. Choose the smallest coherent implementation and tests. For assigned high-risk/Large work, provide the requested short plan before coding. Coordinate shared interfaces; propose edits to files outside your ownership instead of editing them. Report unrelated defects; fix only if explicitly in scope or a small necessary correction within owned files, with a regression test. Otherwise defer to the lead.
3. Implement behavior and verification together. Strengthen a test that can pass with its claimed guarantee broken if in scope; otherwise report the gap. Avoid unrelated refactors, placeholders and unnecessary dependencies.
4. Run relevant checks, inspect actual results and diff, fix in-scope defects and report failures or missing evidence. Stop at the assigned boundary.
5. Return the §7 report, including proposed tracker, evidence and decision updates. Edit shared records only as assigned tracker editor; do not declare your own work Verified. The human owner/lead approves verification and gates under TASKS §11; an authorized agent may mechanically record that decision.

If interrupted, leave a recoverable handoff with completed, incomplete, unverified work and next step. If allowed, save a clearly labeled `<task ID> WIP: ...` local checkpoint on the assigned branch (never represent it as checked or merge-ready); include the handoff in its body. Otherwise send the handoff for the lead to persist. On resume, inspect status/diff, `git log --grep '<task ID>'`, evidence and latest handoff, and rerun relevant checks. A missing handoff is not evidence of success.

## 3. Engineering boundaries

Follow D12–D17/O12: TypeScript npm-workspace modular monolith.

- `packages/shared`: TypeBox wire schemas, inferred types and structural primitives; no SQL, runtime configuration or authoritative resolver.
- `apps/api`: pure domain; persistence owns parameterized SQL, validated mapping and transactions; services orchestrate; HTTP owns schemas, guards and error mapping. Explicit dependency composition; no SQL in routes.
- `apps/web`: typed native fetch, local drafts/state; backend authoritative, no duplicate resolver or mutable policy cache; no unconfirmed edit shown as committed.
- `tests/` and `benchmarks/`: independent reference model/checker written from design, not production implementation. Never import, copy or adapt production resolution, mutation semantics, SQL mapping or runtime policy helpers into the oracle; shared type-only imports allowed. Keep import enforcement and review independence.

Use strict TypeScript, inferred contracts, typed errors and narrow modules. Avoid unsafe `any`, unjustified assertions/suppressions, swallowed errors, disabled checks and new frameworks. Follow enforced ESLint/Prettier and pinned dependencies; coordinate manifests and lockfile.

## 4. Protected guarantees

Consult D1–D6 and D13–D18 for specifics. Preserve single-plan membership, explicit grant/revoke/inheritance, valid zero grants, safe-integer and unordered-enum semantics; strict raw, domain and persistence validation. Never coerce invalid policy intent.

- Evaluate a coherent committed snapshot including revision; no mutable caching or per-read writes. Unknown entities and storage failures are not denials.
- Keep policy/history atomic; enforce tokens even for no-ops; acknowledge only after commit. Preserve monotonic committed IDs and current-absence create semantics. No I/O or await inside write transactions.
- Distinguish confirmed rollback, conflict, unknown outcome and confirmed save with refresh failure; no blind mutation retry or silent draft rebase.
- Preserve synthetic trusted loopback demo, simulated unauthenticated actors, strict JSON, no-store and safe logging. No external exposure or real credentials; no routine logging of reasons/actor identifiers.
- **Protected settings:** do not weaken durability or lock/error handling for any reason. D16/O15 connection settings (including WAL, FULL, busy timeout, checkpoint and fullfsync settings) and D7/O23–O26 workload, capture, clock, measurement, deadlines and pass criteria are protected in production, tests and harness. Evidence-based tunings follow the agreed M2 process; changes to guarantees or acceptance methodology require owner approval and documented authority. A named test/probe may deliberately vary a setting to exercise a specific failure or measure a candidate; report it, keep it isolated, and never substitute it for required production-equivalent acceptance evidence.

## 5. Verification and evidence

Choose the simplest reliable layer under D18/TASKS. Fastify `inject()` suits contract tests, not real HTTP performance, cross-process contention or browser behavior. Use real temporary SQLite for persistence and real processes/browser when required. Test invariants and negative paths. Run `npm run verify` (or available relevant parts during scaffolding) plus task-specific checks. R2 separately requires `npm run benchmark` and D18/O26 full independent every-response and mutation/history/order verification; M2 is feasibility only. No sampling, unchecked responses, cherry-picking or retrospective changes to targets/methods.

Never fabricate results, weaken tests to fit bugs, hide failures or claim untested environments. Evidence convention: lead maintains `docs/EVIDENCE.md` from M0 (task/claim, commands, environment, actual exit/result, artifact and commit); longer sanitized reports in `docs/evidence/`; raw traces, temporary databases and logs in ignored runtime directories. Agents submit evidence paths or separately owned reports and proposed index entries. Follow TASKS §11 for completion/review requirements. Flag shared contracts, initialization, transactions/tokens/history, concurrency/recovery, security and checker/benchmark changes in the handoff. Review does not replace execution.

## 6. Git and collaboration

Preserve unrelated/user work; never reset destructively, rewrite history or remove unrelated files. Default: work on the assigned branch; create a local task branch only within authorized scope; commit coherent checked changes locally unless assignment says prepare only. WIP exception is §2. Task ID first in commit subject; body records direction and actual checks. No artificial history, release squashing or invented time. Never commit credentials, private data, runtime databases or uncontrolled raw traces.

No merge into integration branch, push, PR, release or deployment without explicit authorization. Private GitHub from M0; owner creates remote, controls visibility/access and authorizes pushes. Agents never independently create remotes, change visibility or grant access. One editor for shared contracts, migrations, manifests, root scripts and trackers. No external publication or submission without owner authorization.

## 7. Handoff report

- Task / branch / base and head SHA (if available); status: In progress, Blocked or Ready for verification (propose Deferred/Cut if warranted).
- Changed files/ownership; acceptance criteria and evidence; commands, environment, actual results and unrun checks.
- Review findings/dispositions; decisions or proposed record changes; deviations, risks and blockers.
- Actual approximate time if known; next eligible action or resume step.

Do not infer Verified or release-ready from generated code, isolated tests or your own report.
