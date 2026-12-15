reqs not read

# Solovis Entitlements Service

Answers "may this account use this capability, and at what value?" from plans and
per-account overrides, explains the answer, keeps a history of every change and
has an admin UI. It is a **local demonstration on synthetic data with no
authentication**. Of the optional goals, two are done: agreement between two
instances on one machine (`npm run test:s3`) and a private cloud deployment
([`infra/`](infra/README.md)). Time-based entitlements and outage evaluation are
not built. See
[`DECISIONS.md`](DECISIONS.md) for why, and
[`docs/EVIDENCE.md`](docs/EVIDENCE.md) for what was actually run.

## What has been verified, and at which commit

- **Core behaviour:** implemented and verified through milestone M5, on the
  reference Mac, by independent review and in CI.
- **Changed since:** screens, the plan and account responses, the database schema
  (plan descriptions) and the demo data. Earlier batches received independent
  review. See the evidence index for the latest local checks and review status.
  The owner has since verified the affected tasks ([`TASKS.md`](TASKS.md)).
- **Performance:** the official benchmark passed at `8832d5d` on the reference
  Mac with 2,049.93 evaluations per second during edits. Dispatch p50 / p95 / p99
  were 0.51 / 0.88 / 1.46 ms. The checker found zero incorrect decisions.
  [Benchmark report](docs/evidence/m8-t01/report.md)
- **Linux CI:** passed at `8832d5d`, the benchmarked commit.
- **Release candidate:** `8832d5d` passed CI, the benchmark and a fresh-clone run
  on the reference Mac ([record](docs/EVIDENCE.md)). Later commits change
  documents and add the shortcut scripts (`npm run demo`, `check`, `check:all`);
  the application and benchmark code are unchanged.

## Run it

You need Node.js 26.15.0 (in [`.nvmrc`](.nvmrc), bundled with npm 11.21.3); other
major versions are refused. No Docker, database server or account is needed.
Tested on macOS 14.4.1 (Apple M1 Pro) and in CI on
Ubuntu 24.04 x64. Windows is untested.

```bash
npm ci
```

```bash
npm run demo
```

`demo` builds, creates the demo database only if there is none (it never replaces
one), and starts the server. To do each step yourself, run `npm run db:init`,
`npm run build` and `npm start`.

Startup requires a database with this build’s schema and seed identity. If you
have an incompatible database, set `ENTITLEMENTS_DB_PATH` to a new file before
running `db:init` and use the same setting for `npm start`. Keep the old file and
a compatible build to read its edits and history.

```bash
npm start
```

Open <http://127.0.0.1:3000>. Stop with Ctrl-C. `ENTITLEMENTS_PORT` changes the
port (it applies to `npm run demo` too). Dependency install scripts are blocked on purpose; `better-sqlite3` ships
prebuilt binaries.

## A short walkthrough

Use a fresh demo database. If you set `ENTITLEMENTS_PORT`, use that port in both
the browser URL and the curl command. Run the curl example before editing Pro
if you want to see the original value of 25.

1. **Check** (the "Check entitlement" page). Each result says whether it was
   allowed, the value, and whether the plan, an override or the default decided.
   Use **Change account** between checks to pick a different account.

   | Account | Capability | What it shows |
   | --- | --- | --- |
   | `acct_000003` | `portfolios.max` | Allowed 25, from the `pro` plan |
   | `acct_000007` | `exports.monthly` | Allowed with a limit of 0, from an account override |
   | `acct_000003` | `api.access` | Denied by default: nothing grants it |
   | `acct_000002` | `api.access` | Granted by an override |
   | `acct_000001` | `support.tier` | Revoked by an override |

2. **Edit a plan.** Under Plans, open Pro, change `portfolios.max` to 30 with a
   reason, and save. The change appears in the history below, and checking
   `acct_000003` again gives 30.
3. **Override an account.** Open `acct_000003` under Accounts. Each card shows
   what the account gets now and where it comes from. On `api.access`, choose
   **Add override**, select **Grant**, and choose **Create override**. Check that
   it is allowed. Then use **Remove override** and **Confirm removal**, and check
   that it is denied by default again.
4. **Competing edits.** Open Free in two tabs and start editing `portfolios.max`
   in both before saving. Save different values, one tab at a time. The second
   save reports a conflict and keeps your draft for review.

To check the Pro example over HTTP:

```bash
curl http://127.0.0.1:3000/v1/accounts/acct_000003/entitlements/portfolios.max
```

Routes, errors and response shapes are defined in `packages/shared/src/` and
described in D14 of [`TECHNICAL_DESIGN.md`](TECHNICAL_DESIGN.md).

## What is guaranteed

A successful evaluation started after an edit is acknowledged sees that edit or
a newer state. One that overlaps an edit may see the old or the new state. Decision, value
and explanation always come from one committed state ([D6](TECHNICAL_DESIGN.md)). A rejected or rolled
back edit is never visible; if the outcome of a write cannot be established the API says `unknown`, and you should read the current value before trying again. There is **no power-loss guarantee**: SQLite runs with `synchronous=FULL` but `fullfsync` off, so on macOS a power cut can lose an acknowledged edit.

## Verify it

```bash
npm run check
```

`check` installs the Chromium browser, then runs `npm run verify`. For the whole
set of checks in one go, `npm run check:all` adds `verify:negative` and `test:s3`
(a few minutes more). Without the shortcut: `npx playwright install chromium`,
then `npm run verify`.

`verify` is the same gate CI runs: README first line, formatting, types, lint,
unit, integration, property and process tests, SQLite and parser probes, build and
the browser tests.

| Command | What it does |
| --- | --- |
| `npm test`, `npm run test:coverage` | Vitest, and with V8 coverage in `coverage/` |
| `npm run test:e2e` | Build, then browser tests in Chromium on a throwaway database |
| `npm run test:concurrency` | Competing writers in separate server processes, and injected faults |
| `npm run test:s3` | Optional: build, then two server processes on one database must answer identically, also during edits |
| `npm run verify:negative` | Shows the gate failing on deliberate violations, in a temporary copy |
| `npm run benchmark` | Build, then the 60 s load test with every answer checked (about two minutes) |
| `npm run benchmark -- --correctness-only` | Checks answers during edits at a low rate, for slower machines |
| `npm run benchmark:checkpoint` | Cost of one WAL checkpoint to nearby reads (about five minutes) |

The benchmark exits 0 on a pass, 2 if targets are missed, 1 on a wrong answer and
3 if the run is not valid evidence. Its targets (at least 2,000 reads a second,
p50 5, p95 10 and p99 20 ms, with 1 edit a second on 100,000 accounts) apply to
the reference machine, an Apple M1 Pro with 16 GiB; see [D7 and its amendment](TECHNICAL_DESIGN.md).
Keep the machine otherwise idle. See the
[latest benchmark report](docs/evidence/m8-t01/report.md).

### What the tests cover, and why

The risk in this service is a wrong or stale answer, so testing is weighted
towards that.

- **The resolver is pure** and is tested by example and by property: precedence,
  default denial, zero, isolation between accounts.
- **Persistence and edits use real SQLite files,** not mocks: constraints,
  rollback at each step, lost acknowledgements, a full disk, damaged pages.
- **Concurrency uses separate processes,** because one process would serialize the
  very contention being tested.
- **A second implementation judges the first.** `tests/reference/` and
  `benchmarks/checker/` are written from the design and may not import production
  code, which lint and a test enforce. The benchmark's answers are replayed
  against them in order.
- **The API is tested for exact bodies and refusals,** and the browser tests drive
  the required workflows, conflicts and unconfirmed saves.

Coverage has no percentage gate; it is read to find untested branches. The evidence index maps requirements to tests.
"Done" is defined in [`TASKS.md`](TASKS.md) section 11.

## Data, backup and recovery

`npm run db:init` creates `var/entitlements.sqlite3` with demo data. Options go
after `--`: `--profile demo|acceptance`, `--database <path>`, `--manifest <path>`
(also writes the seed as JSON). `ENTITLEMENTS_DB_PATH` points `npm start` and
`db:init` at another file.

It never replaces a file: if the database, its `-wal`, `-shm` or `-journal` file,
or the manifest already exists, it refuses. Use a new path for fresh data, on a
local filesystem that supports hard links, and keep other tools away while it
runs. A killed run can leave a `.init-*` directory or a manifest without a
database; inspect them before removing them.

**Back up** with the server and every other process using the database stopped.
Copy the database file and, if one is still there, its matching `-wal` file into a
new directory. Keep the two together and **keep their names**: a `-wal` file that
no longer matches the database name is ignored and its edits are lost.

**Restore:**

1. **Close every admin tab and stop every API client**, then stop the server. A
   draft or client opened before the restore holds a revision token that can match
   the restored database, so it could apply an edit you meant to discard.
2. Copy the backup directory to a new place, such as `var/readme-restore/`.
   Keep the original database and backup files.
3. Check it (run from the repository; it should print `ok`):

   ```bash
   ENTITLEMENTS_DB_PATH=var/readme-restore/entitlements.sqlite3
   node -e "const db=require('better-sqlite3')(process.argv[1],{fileMustExist:true}); console.log(db.pragma('integrity_check',{simple:true})); db.close()" "$ENTITLEMENTS_DB_PATH"
   ```

   Set the path above to the database in your restored directory.

4. Run `ENTITLEMENTS_DB_PATH="$ENTITLEMENTS_DB_PATH" npm start` in the same shell,
   then reopen the UI and confirm it shows the restored values and history.

Do not run `db:init` on a restored copy. Startup refuses a database whose schema or
seed identity does not match this build. An older backup loses every later edit,
**including revocations**, and revision numbers are used again.

What has been tried: a stopped server that left no `-wal` file, its database
copied to a new path and served. A restore that includes a leftover `-wal` file
has **not** been tested.

**Growth and failures.** Every accepted change adds a history row that is never
deleted or archived, so watch disk space; retention is future work. A write that
cannot be stored is reported as `not_committed` or `unknown`. After an `unknown`,
or if corruption is found, the server may stop serving (`/health/ready` returns
503): free space or repair, restart, then read the current value.

## Limits

- **No authentication.** The API listens on `127.0.0.1` and refuses other hosts,
  other web origins and cross-site browser requests, which keeps ordinary web
  pages out. Any program on the same machine can still call it, and can edit as
  either administrator: the names in the "Admin:" picker are unverified labels. Do not expose it
  through port forwarding or a proxy; the SSH tunnel of the optional server below,
  which only its key holder can open, is the one exception.
- One host and one database file; no outage mode or time-based rules. The
  optional cloud server below is private, for demonstration only.
- Plans, capabilities and accounts are seeded; they cannot be created or deleted.
- The UI is tested in Chromium only, with no screen-reader trial.
- Performance was measured on one machine and is not a capacity claim.

## Developing

`npm run dev:api` (after `db:init` and `build`) and `npm run dev` serve the API and
a reloading UI at <http://127.0.0.1:5173>. `npm run format:check`, `lint`, `typecheck` and `probes` run
parts of the gate; `npm run format` rewrites files to the house style. Databases, traces and logs stay under the
ignored `var/`.

## Releasing

From a clean clone of the candidate commit: run the four setup commands,
`npx playwright install chromium` and `npm run verify`; confirm CI passed on that
commit; rerun the benchmark on that exact commit; review security advisories for
the dependencies, Node and SQLite; then tag the benchmarked commit. Record the
commit and results in the evidence index in a later, documents-only commit. The
release checklist is in `TASKS.md` (M6-T03, M8).

## Optional cloud server

[`infra/`](infra/README.md) defines a private, single AWS server for the demo,
reached only through an SSH tunnel. It was deployed from a fresh clone, checked
and torn down ([record](docs/evidence/m7-t05/deployment.md)).

## Project documents

| Document | Role |
| --- | --- |
| [`REQUIREMENTS.md`](REQUIREMENTS.md) | Requirements and acceptance criteria |
| [`DECISIONS.md`](DECISIONS.md) | Choices, alternatives and trade-offs |
| [`docs/EVIDENCE.md`](docs/EVIDENCE.md) | What was run, where, and with what result |
| [`TECHNICAL_DESIGN.md`](TECHNICAL_DESIGN.md) | Architecture, contracts and guarantees |
| [`TASKS.md`](TASKS.md) | Plan, gates, status and definition of done |
| [`AGENTS.md`](AGENTS.md), [`AGENT_PROMPTS.md`](AGENT_PROMPTS.md), [`AGENT_WORKFLOW.md`](AGENT_WORKFLOW.md) | How coding agents were directed |
