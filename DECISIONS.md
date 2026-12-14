# Engineering decisions

The service answers "may this account use this capability, and at what value?"
from plans and per-account overrides, explains the answer, and lets administrators
change policy safely. The full design is in
[`TECHNICAL_DESIGN.md`](TECHNICAL_DESIGN.md), results in
[`docs/EVIDENCE.md`](docs/EVIDENCE.md), and the dated working record in
[`docs/DECISION_LOG.md`](docs/DECISION_LOG.md).

## Key choices, and what was rejected

**One plan per account, plus overrides.** A capability is a yes/no, a whole-number limit or a named tier; tiers have no ranking and there is no "unlimited". An override is either a grant with its own value or a revoke, and it replaces the plan's grant completely. Nothing granted means denied. Access follows the grant or revoke, never the value, so a limit of zero is still a grant. An unknown account or
capability is an error, not a "no". Rejected: several plans per account, because
overlapping limits need a rule for combining them and tiers have no natural order.
If that is needed, an account-plan table and explicit combining rules are the path.

**One application, SQLite, no cache.** Each evaluation is one indexed `SELECT`
that reads the account, plan, override and current policy revision together, so
the decision and its explanation cannot disagree. Rejected: in-memory snapshots
(faster reads and outage tolerance, but publication and recovery to get right), a
selective cache (the easiest way to serve a stale or mixed answer), separate
services (operational cost with no benefit here) and PostgreSQL (not justified for
a read-heavy workload a reviewer should run with no infrastructure).

**Strong consistency.** An evaluation that starts after an edit is acknowledged
sees it; one that overlaps may see the old or the new state, never a mixture.
Rejected: eventual consistency, because a revoked entitlement that keeps working
is a contractual and security problem, not only a billing one.

**Edits that do not silently overwrite each other.** Each entry carries a token,
the history ID of its last change; a stale token is a conflict, including after delete and recreate. (One accepted gap: creating an entry succeeds even if someone created and deleted it unseen.) Policy and history commit in one transaction with
`synchronous=FULL`, and triggers refuse changes to history. If the outcome of a
write cannot be established, the API says `unknown`, retires the connection if it
cannot be trusted, and nothing retries automatically. Rejected: last write wins,
and one global version number, which would make unrelated edits conflict.

**TypeScript end to end.** Fastify, `better-sqlite3`, schemas shared by server and
browser, and a React UI served by the same process. Go was considered for
performance; shared contracts mattered more, and measurement came early (M2) so
the choice could still be reversed.

## Trade-offs accepted

- **Evaluation needs the database.** If it cannot be read, the answer is a service
  error and callers should fail closed. No outage mode.
- **One host.** The SQLite driver is synchronous, so a slow write or lock wait holds up the event loop (lock waits are capped at
  25 ms, slow writes are not), and writes are serialized.
- **No authentication.** A local demonstration on synthetic data: it listens on
  loopback and refuses foreign hosts and origins, and "acting as" names are labels.
- **Durability stops short of power loss.** `synchronous=FULL` with `fullfsync`
  off: on macOS a power cut can lose an acknowledged edit.
- **History only grows.** There is no retention or archiving.
- **Load client.** The benchmark uses Node's HTTP client rather than the `fetch`
  named in the design, to control connection reuse without another dependency.

## What the measurements show, and do not

At 100,000 accounts, 2,000 reads and 1 edit a second for 60 s on a MacBook Pro
(M1 Pro): 2,050 requests a second offered and achieved, latency from scheduled
time p50 1.5 ms, p95 2.4 ms, p99 3.6 ms (targets 5, 10 and 20), and all 123,000
measured reads and their explanations correct. Correctness is judged by a checker
and reference model that share no production code. A single checkpoint measured
apart took a median of 1 to 5 ms.

This is one machine, one finite run with a single writer (competing writers are
tested separately), and not a production capacity claim. The edits touched
two entries, no automatic checkpoint fell inside the run, and no override edit was
observed from both sides by overlapping reads (process tests cover that). The UI
is tested in Chromium only, with no screen-reader trial.

## With more time

Real authentication and authorization first. Then: history retention and backup
tooling; a broader load (many edited entries, sustained writes with checkpoints,
a second machine); other browsers and an accessibility pass; and, if more than one
host were needed, PostgreSQL behind the same resolver and contracts.

## Deliberately left out

- **Time-based entitlements (S1):** deferred; "what was true then" needs effective
  dates and a decision about which history answers it.
- **Evaluation during outages (S2):** not built. It needs an agreed limit on how
  stale a grant may be, especially a revoked one.
- **Agreement across instances (S3) and cloud deployment (B1):** not built or
  claimed, because verifying the core came first and both are optional. Tests do
  show one server process seeing another's acknowledged edit.
- **A second benchmark at 500 accounts:** dropped from the plan; only the
  100,000-account run counts.
- **Also:** creating plans, capabilities or accounts, moving an account between
  plans, bulk edits, usage metering, unlimited values, and a published OpenAPI
  document (cut; shared schemas and response tests are the contract).

## How the work was directed

Requirements, design and task plan were written with AI assistants before any
code. A coding agent then built one milestone at a time; each gate needed the
owner's approval, and risky work a review by someone who had not written it
(some late fixes were accepted unreviewed). Reviews found real defects, such as
a checker change that could hide wrong answers when an edit was never sent.
Commit subjects carry task IDs.

## Time spent

Implementation commits run from the evening of 13 to 14 December 2026. Counting
gaps of up to 45 minutes between commits, that is about 14 hours of activity,
including agent runs and waits for approval. Planning before the first commit is
not included.
