# Engineering decisions

*Working draft — expand and finalize at handoff after implementation and verification; keep the final document to about two pages, no more.*

## Single-plan membership (D3)

Each customer belongs to exactly one plan, consistent with the brief’s framing. We considered multiple non-conflicting plans and fully composable plans, but deferred both because overlapping numeric limits require aggregation rules and unordered tiers have no inherent precedence. The single-plan model simplifies evaluation, explanations, administration and correctness verification. Account overrides support individual exceptions. If multiple memberships become necessary, we would introduce an account-plan junction table, define explicit aggregation semantics and update the resolver, API contracts and tests accordingly.

## Private repository and agent publication boundaries (13 December 2026)

Owner selected Option A: private GitHub repository from M0, Actions enabled, canonical requirements/design/tasks and agent guidance included, reviewer access granted at submission. Public hosting was rejected to avoid disclosing brief-derived materials; local-only development would defer actual CI evidence. Agents may create local commits and branches within assigned scope; remote pushes require explicit authorization. Agents never independently create remotes, change visibility or grant access. Sharing optional prompts/transcripts remains a separate owner choice. Repository creation, CI and reviewer access are planned, not completed.

## Task-plan reconciliation (13 December 2026)

The independent task review was incorporated as targeted v1.1 refinements without changing the requirements or architectural guarantees: predeclared M2 feasibility criteria, exact independent response checking, reusable trace/launcher/fault interfaces, risk-based reviews, one evidence index and safe parallel work. We retained the M1 initialization integrity tests and M5 clean-checkout gate, and measure scheduler lateness rather than requiring an unrealistic literal zero. Material target changes still require approval; final targets and validity minima will be recorded from M2 evidence before acceptance. No implementation or verification claimed.

## Agent-guidance reconciliation (13 December 2026)

Human owner retains material decisions, scope cuts, verification/gate approval and publication authority; agents retain routine implementation autonomy, with approval possible for a coherent batch. Standing rules live in AGENTS.md, assignments in AGENT_PROMPTS.md and coordination in AGENT_WORKFLOW.md. Protected benchmark methodology and independent oracle implementation are explicit; persistent handoffs and a single evidence index support resumption and credible verification. No implementation or agent-tool loading check has occurred.

## M0 foundation choices (13 December 2026)

- **TypeScript 6.0.3**, the newest version inside the typescript-eslint peer range.
- **Dependency install scripts are denied.** better-sqlite3 ships prebuilds, including linux-x64 (not yet run on Linux).
- **Batch branch:** M0 is on `m0-foundation`; `main` stays unborn until the owner approves the gate.
- **Contract additions beyond D14, proposed for owner acceptance:** evaluation as a four-branch union; named protocol error codes, including 403 `forbidden`; separate read and per-route mutation errors, with `outcome` required on mutations; route-specific mutation responses; actors use the identifier grammar; text must be well-formed Unicode.

