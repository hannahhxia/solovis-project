# Reusable coding-agent prompts

Solovis Entitlements Service — assignment templates, subordinate to `AGENTS.md` and the canonical documents. Fill placeholders; omit optional lines. Start only authorized work. Confirm the tool has loaded the root instructions.

## 1. Implementation — task or compatible batch

> Execute **[TASK ID(S)]** from `TASKS.md` following `AGENTS.md`. Base **[branch/commit]**; working branch/worktree **[location]**; editable files/modules **[paths]**; referenced design/AC checks **[IDs/checks]**. Commit policy **[prepare only / local commits on assigned branch]**. Additional constraints **[optional]**.
>
> [For high-risk/Large tasks:] Before editing, provide a short plan covering files, interfaces, verification and open questions. Wait for lead confirmation only when requested at dispatch; otherwise proceed autonomously if within agreed design.
>
> [If resuming:] Follow AGENTS.md's resume rule. Stop at the task boundary and return the §7 handoff with actual evidence and proposed tracker changes.

## 2. Independent code review

> Review **[TASK ID(S)]**, **[base..head / diff]** independently. Follow `AGENTS.md`. Establish expected behavior from task, requirements and relevant design before reading the implementer's report; treat it as claims to check, not evidence. Inspect actual changes and tests.
>
> Check correctness, contract consumers, failure behavior, scope, maintainability and whether tests could pass despite a broken guarantee. Focus on task-specific risks, including oracle independence (no copied production semantics) where relevant. Run safe targeted checks; distinguish confirmed defects, untested risks and preferences. Do not change the reviewed tree, tracker or commits. Temporary probe tests/scripts outside it or in an isolated throwaway worktree are permitted; preserve findings and proposed regression tests, not probe changes in the reviewed branch.
>
> Return severity, file/line or evidence, violated task/design/AC, consequence, proposed correction/regression test, commands/results and unverified areas. Recommend Accept, Corrections required or Blocked. Do not certify status or manufacture findings.

## 3. Reconcile review findings

> Evaluate **[REVIEW / FINDING IDS]** for **[TASK ID(S)]** against actual code and canonical authority. Follow `AGENTS.md`. Classify each: **Fix** (warranted, in scope), **Defer** (valid but optional; record rationale), **Reject** (with evidence), or **Escalate** (owner decision).
>
> Apply only authorized focused corrections, regression tests and affected checks. Return dispositions, changes, evidence, outstanding risks and commit status in the §7 handoff. Request focused re-review of material high-risk corrections; do not reopen settled design unilaterally.

## 4. Milestone verification — gate audit

> Independently assess **[MILESTONE ID]** at integrated **[commit SHA]** against TASKS §6/§11 and D19. Inspect required tasks, prerequisites, deliverables, actual evidence, review results and limitations; don't trust checked boxes. Run applicable checks safely; distinguish executed, previously recorded and unavailable checks. For M2 assess the predeclared criteria, actual risk measurements and checker feasibility; for M5/M6/M8 assess applicable AC traceability, full acceptance benchmark, CI, reproducibility and scope disposition. Use controlled reference-machine reports rather than noisy CI latency as evidence. M2 is not final R2 acceptance; optional work is not a core prerequisite.
>
> Return PASS/FAIL/BLOCKED **recommendation** with each gate condition, evidence, commands/results and remaining issues. Distinguish verified release from actual submission at M8. Do not change code, gates, tracker status or release state. Human lead decides.

## 5. Debugging and feasibility investigation

> Investigate **[FAILURE / ISSUE]** in **[TASK / COMMAND / ENVIRONMENT]**. Scope **[investigation only / focused fix authorized]**. Follow `AGENTS.md`. Reproduce safely with disposable data; separate observed facts from hypotheses. Isolate causes with controlled experiments. For performance, measure before tuning; separate HTTP/queue, query, lock, commit/checkpoint, event-loop and harness effects. Preserve protected settings and evidence methodology; report candidate deviations as isolated probes.
>
> Where practical, demonstrate a failing reproduction before fixing it and passing afterwards. Return reproduction, evidence, cause/confidence, alternatives, proposed or authorized fix, verification and owner decisions needed. If not reproduced, say so.
