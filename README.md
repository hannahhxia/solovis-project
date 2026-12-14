reqs not read

# Solovis Entitlements Service

> **Status: in development.** The API is implemented; the web UI has plan, account and entitlement-check pages, with change history on the plan and account pages. This README is a stub; the reviewer guide (prerequisites, `npm ci`, `npm run db:init`, `npm run build`, `npm start`, `npm run verify`, `npm run benchmark`) is written in task M6-T01.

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

## Commands (current state)

Prerequisites: Node.js 26.15.0 (`.nvmrc`) with npm 11.21.3. Install with `npm ci`; `.npmrc` enforces the engine range, and dependency install scripts are blocked (`allowScripts`); `strict-allow-scripts` fails an install that meets an unreviewed one.

| Command | What it does | Status |
| --- | --- | --- |
| `npm run verify` | The shared quality gate, run identically in CI: README first line → Prettier check → typecheck → ESLint → Vitest → native/parser/stack probes → build → browser tests (needs `npx playwright install chromium` once) | Implemented (M0-T04, M5-T07) |
| `npm run check:readme` | Exact README first-line check (raw bytes) | Implemented |
| `npm run format` / `npm run format:check` | Prettier write / check | Implemented |
| `npm run typecheck` | Strict TypeScript for every project, including tests and scripts | Implemented |
| `npm run lint` | ESLint (type-checked rules, module boundaries, oracle import restriction), zero warnings | Implemented |
| `npm test` / `npm run test:coverage` | Vitest unit/property/tooling tests / with V8 coverage in `coverage/` | Implemented |
| `npm run probes` | SQLite compatibility, source-aware JSON parsing and stack smoke probes | Implemented (M0-T02/T03) |
| `npm run build` | Builds shared, API and web | Implemented (no application behavior yet) |
| `npm run verify:negative` | Shows that verify fails on deliberate violations, using a temporary copy of the tree | Implemented |
| `npm run dev` | Serve the web UI at `http://127.0.0.1:5173`, proxying the API on port 3000 | Implemented (M4) |
| `npm run dev:api` | The API for `npm run dev`, accepting the UI's origin; needs `npm run db:init` and `npm run build` first | Implemented (M4-T01) |
| `npm start` | Serve the UI and API together at `http://127.0.0.1:3000` (`ENTITLEMENTS_PORT`) after `npm run db:init` and `npm run build`. Local demo only: no authentication | Implemented (M4-T01) |
| `npm run test:e2e` | Build, then run the browser tests in Chromium against a throwaway database; needs `npx playwright install chromium` once | Implemented (M4-T07) |
| `npm run db:init` | Create and seed a new database (below) | Implemented (M1-T06) |
| `npm run test:concurrency` | Competing writers in separate server processes, and injected faults | Implemented (M5-T01) |
| `npm run benchmark` | Build, then the sustained benchmark with every answer checked (about two minutes; keep the machine otherwise idle). `-- --correctness-only` checks answers at a low rate. Exit 0 pass, 2 targets missed, 1 wrong answer, 3 invalid evidence | Implemented (M5-T05); acceptance run is M5-T06 |
| `npm run benchmark:checkpoint` | Cost of one WAL checkpoint to the reads around it, measured apart from the benchmark (about five minutes) | Implemented (M5-T06) |

## Local access only

The API has no authentication. It listens on `127.0.0.1` and refuses requests whose `Host` is not `127.0.0.1` or `localhost` on its own port, requests from another web origin and cross-site browser requests. These stop ordinary web pages from reaching it; any program on the same machine still can. Do not expose it through port forwarding or a proxy. `ENTITLEMENTS_DEV_UI_PORT` additionally accepts the origin of a development UI on that port.

## Database setup

`npm run db:init` creates `var/entitlements.sqlite3` with the demo data. Options go after `--`: `--profile demo|acceptance`, `--database <path>`, `--manifest <path>` (also writes the seed as JSON). `ENTITLEMENTS_DB_PATH` changes the default path.

It never replaces a file: if the database, one of its `-wal`, `-shm` or `-journal` files, or the manifest already exists, it refuses to replace that file. Use a new path for fresh data. Initialize in a directory you control on a local filesystem that supports hard links, without other tools modifying the target or its sidecars. Use a separate directory for the manifest if either filename contains non-ASCII characters. A failed or killed run can leave the optional manifest without a database. A killed run can also leave a `.init-*` directory beside the target. If needed, inspect those files before removing them or choose fresh paths.

## Local runtime data

Databases, raw benchmark traces and logs belong under the ignored `var/` directory and are never committed.
