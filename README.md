reqs not read

# Solovis Entitlements Service

> **Status: foundation (M0) in progress.** No application behavior is implemented yet. This README is a stub; the reviewer guide (prerequisites, `npm ci`, `npm run db:init`, `npm run build`, `npm start`, `npm run verify`, `npm run benchmark`) is written in task M6-T01.

The very first line of this file must stay exactly `reqs not read` (REQUIREMENTS.md R3, AC4). An automated check enforces this.

## Project documents

| Document | Role |
| --- | --- |
| [`REQUIREMENTS.md`](REQUIREMENTS.md) | Sole authority for requirements and acceptance criteria. |
| [`TECHNICAL_DESIGN.md`](TECHNICAL_DESIGN.md) | Selected architecture, contracts and guarantees (D1–D19, O01–O33). |
| [`TASKS.md`](TASKS.md) | Execution plan, dependencies, milestone gates, status and definition of done (§11). |
| [`DECISIONS.md`](DECISIONS.md) | Significant decisions and trade-offs. |
| [`AGENTS.md`](AGENTS.md) | Standing instructions for coding agents. |
| [`AGENT_PROMPTS.md`](AGENT_PROMPTS.md), [`AGENT_WORKFLOW.md`](AGENT_WORKFLOW.md) | Agent assignment templates and coordination workflow. |
| [`docs/EVIDENCE.md`](docs/EVIDENCE.md) | Index of verification evidence (commands, environment, results, commits). |

## Local runtime data

Databases, raw benchmark traces and logs belong under the ignored `var/` directory and are never committed.
