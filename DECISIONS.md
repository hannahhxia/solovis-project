# Engineering decisions

The service answers "may this account use this capability, and at what value?"
from plans and per-account overrides, explains the answer, and lets administrators
change policy safely. Design: [`TECHNICAL_DESIGN.md`](TECHNICAL_DESIGN.md).
Results: [`docs/EVIDENCE.md`](docs/EVIDENCE.md). Working record:
[`docs/DECISION_LOG.md`](docs/DECISION_LOG.md).

## Key choices, and what was rejected

**One plan per account, plus overrides.** A capability is a yes/no, a whole-number
limit or an unranked named tier. An override grants its own value or revokes, and
replaces the plan's grant completely; nothing granted means denied. Access follows
the grant or revoke, never the value, so a limit of zero is still a grant. Unknown
accounts and capabilities are errors, not a "no". Rejected: several plans per
account, because overlapping limits need a combining rule and tiers have no order.

**One application, direct SQLite reads, strong consistency.** Each evaluation is
one indexed `SELECT` that reads account, plan, override and policy revision
together, so the decision and explanation cannot disagree. A successful evaluation
started after an edit is acknowledged sees that edit or a newer state. Rejected:
eventual consistency and caches, because a revoked entitlement that keeps working
is a contractual and security problem; in-memory snapshots, which read faster and
survive outages but need publication and recovery; and separate services or
PostgreSQL, which add infrastructure this read-heavy, one-host workload does not
need.

I would reconsider SQLite if more than one host had to share policy, or if p99
kept missing its target under representative writes and checkpoints after query
and transaction tuning.

**Edit tokens, not last write wins.** Each entry's token is the history ID of its
last change, so a stale edit is a conflict, even after delete and recreate. The
trade-off: unrelated entries never conflict, unlike with one global version, but
creating an entry still succeeds if someone created and deleted it unseen. Policy
and history commit in one transaction. If a write's outcome cannot be established
the API says `unknown`, and nothing retries it automatically.

**TypeScript end to end.** Fastify, `better-sqlite3`, schemas shared by server and
browser, and a React UI served by the same process. Go was considered for
performance; shared contracts mattered more, and early measurement could still
have reversed the choice.

## Extending the catalog

Add plans and capabilities of existing value types in the demo seed. Keep the
capability key for label changes and use a new key if its type or meaning
changes. New value types require changes to the shared contracts, database schema,
resolver, UI and tests. After a seed change, update its version and fingerprint and initialize
a fresh database.

## Trade-offs accepted

- **Evaluation needs the database.** Without it the answer is an error, and
  callers should fail closed.
- **One host, one writer at a time.** SQLite's busy timeout is configured to 25 ms,
  but synchronous database work can still stall the event loop.
- **No authentication.** A local demonstration on synthetic data, listening on
  loopback; the admin names are unverified labels.
- **No power-loss guarantee.** `synchronous=FULL` with `fullfsync` off can lose an
  acknowledged edit on macOS.
- **History only grows.**

## What the measurements show, and do not

The official run used 100,000 accounts and 1 edit a second for 60 s on an Apple M1
Pro. The target was 2,000 evaluations a second; 2,050 were offered and 2,049.95 a
second completed inside the window. All 123,000 measured answers and all 60 edits
were verified, by a checker and reference model that share no production code.
Latency from scheduled time was p50 1.5, p95 2.4 and p99 3.6 ms (targets 5, 10,
20).

Measured separately, median checkpoint time ranged from 1.25 to 5.30 ms across
four scenarios. The official run itself incurred no automatic checkpoint. It was
one machine, one writer and two edited entries, with no override edit observed
from both sides by overlapping reads: not a production capacity claim. The UI is
tested in Chromium only.

## With more time

Authentication and authorization first; then history retention and backup
tooling, a broader load with sustained writes and checkpoints, a second machine,
and an accessibility pass.

## Left out

- **Time-based entitlements.** Scheduling and expiry would require rules
  for overlapping effective periods and tests for decisions at each boundary.
- **Outage evaluation.** Serving cached policy needs a freshness limit and
  recovery rules. A stale answer could let an account use a revoked capability.
- **Catalog and account administration, plus bulk edits.** The seeded catalog
  supports the individual edit workflows. Creating and deleting records would
  add rules for affected grants and assignments. Bulk edits would also need
  conflict handling and a clear policy for partial failure.
- **Metering and unlimited values.** Metering needs usage events and counters.
  Unlimited values need a separate representation and agreement with callers
  about how to enforce them.

## Optional work done

**Agreement across instances.** `npm run test:s3` shows it for two processes
on one database and one machine, which says nothing about scaling across
machines.

**Cloud deployment (B1).** One AWS server, defined in [`infra/`](infra/README.md)
and **private on purpose**. The application has no sign-in, so a public address
would let anyone who found it read and change every plan and account. It listens
only on the server itself and is reached through an SSH tunnel, which is why the
browser shows `127.0.0.1` and there is no public link. A public one would first
need authentication, TLS and rate limits. Deleting it (`terraform destroy`) is
not yet tested.

## How the agents were directed

I had agents turn the brief into a requirements list. A separate agent used
those requirements to write the technical design, which then became the task
list. A separate implementation agent worked from that list. At each stage, an
agent who had not done the work reviewed it, and I approved each milestone
before work moved on.

For example, a reviewer found that the benchmark report trusted the request
list saved beside the trace. An altered list and trace could pass together,
so I required the planned requests to be rebuilt and checked against the
server's counters before the official run.

## Time spent

About 17 hours, **estimated from commit timestamps**: gaps of up to 45 minutes are
counted, so it includes agent runs and waits for approval. Planning before the
first commit is not included.
