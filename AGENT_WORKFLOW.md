# Agent execution workflow

Solovis Entitlements Service — coordination under D19/O29. `AGENTS.md` owns standing agent rules, `AGENT_PROMPTS.md` owns assignment templates, and `TASKS.md` owns work, dependencies, evidence gates and review points. No separate orchestration platform or status database.

## Before coding

Use the reconciled tracker and guidance. M0-T01 establishes the repository, canonical root documents, evidence convention, exact README first line, ignore rules, real Git history, and verifies instruction loading for chosen coding tools. Owner establishes private GitHub and authorizes initial push; reviewer access at submission. Drafting these files alone does not complete M0-T01. Start only after authorization.

## Roles

| Role | Responsibility |
|---|---|
| Owner / technical lead (human directing the work) | Sets priorities, assigns work, decides material changes/descoping, approves verification and gates, owns integration/tracker and authorizes release/access. |
| Implementation agent | Delivers bounded implementation, tests, local commits as allowed and actual handoff evidence. |
| Independent reviewer | Checks actual diff and evidence independently; reports findings without altering reviewed work. |
| Verification agent | Audits integrated gate and recommends disposition. |

Agents may fill multiple non-owner roles in separate contexts. The owner may delegate coordination, approved merges, check execution, evidence and tracker editing; delegated mechanics do not grant authority to approve material decisions, self-certify tasks, pass gates or authorize release. A human may review and approve a coherent batch rather than supervise every routine coding choice. Only one designated editor updates shared records at a time.

## Per-task loop

1. **Dispatch:** select eligible work from TASKS; check base/dependencies, ownership and required review. Use implementation template. Request short pre-edit confirmation for high-risk changes when it materially reduces rework; no blanket plan approval.
2. **Implement:** agent works autonomously within assignment and returns AGENTS §7 handoff. Preserve interrupted work under its resume rule.
3. **Review:** use TASKS required independent points; elsewhere proportionate to risk. Review actual code and test evidence; reconcile findings and rerun affected checks.
4. **Integrate:** lead (or authorized delegate) inspects diff, merges approved work and runs applicable integrated verification. Isolated passes are not integrated evidence. Human lead approves Verified under TASKS §11, optionally for a batch; agents may record explicit decisions but not make them.
5. **Track:** designated editor updates TASKS index, evidence and decision records using AGENTS §5/§7. Preserve actual commit/time information and persistent handoffs. No downstream work until prerequisites and applicable gates pass, apart from explicit TASKS preparatory exceptions.

## Parallel work and recovery

Default to one working branch/agent for small sequential tasks. Parallelize only with disjoint ownership, stable contracts and eligible dependencies; TASKS batches control sequencing. Serialize shared contracts, migrations, root scripts/lockfile, app composition and trackers. Other agents propose changes. Use distinct disposable DBs, ports, temp paths and evidence files except deliberate shared-DB contention tests. Do not contaminate timed benchmarks with parallel heavy work. Keep handoffs recoverable in Git/evidence, not only chat.

## Gates, escalation and handoff

TASKS §6 and §11 control gates and done. Failed gates block dependent work. Use AGENTS §1 for escalation and §6 for Git/publication authority; routine work stays autonomous. Human lead reviews gate evidence and authorizes continuation or records blockers/cuts. Final release and actual submission are distinct; optional transcript sharing remains the owner's choice. No additional review cycle or agent framework is required.
