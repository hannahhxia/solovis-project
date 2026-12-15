# Engineering decisions

Plans and account overrides determine access and its value. See the
[technical design](TECHNICAL_DESIGN.md) and [evidence](docs/EVIDENCE.md).

## Key choices, and what was rejected

**One plan per account, plus overrides.** An override replaces the plan's
decision with a grant or revoke. With no grant, access is denied. A limit of zero
is still a grant. Unknown accounts and capabilities return errors. Multiple
plans would need rules for combining numeric limits and ordering unranked tiers.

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

**Per-entry edit tokens.** The last history ID guards each entry against stale
edits, even after deletion and recreation. Unrelated edits leave its token
alone. Creation checks whether the entry is currently absent. Policy and history
commit together. An uncertain write returns `unknown` and requires a fresh read
before retrying.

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

The official run at `69bbbea` used 100,000 accounts and 1 edit a second for 60 s on an Apple M1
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

Add authentication and authorization before broader access. Other priorities
are history retention and backup tooling, load tests with sustained writes and
checkpoints on another machine, and an accessibility pass.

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

**Agreement across instances.** `npm run test:s3` checks two processes sharing
one database on one machine.

**Cloud deployment (B1).** One AWS server, defined in [`infra/`](infra/README.md)
and **private on purpose**. The application has no sign-in, so a public address
would let anyone who found it read and change every plan and account. It listens
only on the server itself and is reached through an SSH tunnel, which is why the
browser shows `127.0.0.1` and there is no public link. A public one would first
need authentication, TLS and rate limits. Deployment from a fresh clone and
deletion (`terraform destroy`) were both tested on a second, temporary server.

## How the agents were directed

Agents turned the brief into requirements. A separate agent wrote the
technical design from those requirements, which became the basis for the
task list. Another agent implemented it. An independent agent reviewed each
stage, and I approved each milestone before work continued. I also asked agents
to write comprehensive prompts for tasks, including reviews and handoffs to other
agents.

For example, a reviewer found that the benchmark report trusted the request
list saved beside the trace. An altered list and trace could pass together,
so I required the planned requests to be rebuilt and checked against the
server's counters before the official run.

## Time spent

About 17 hours, **estimated from commit timestamps**: gaps of up to 45 minutes are
counted, so it includes agent runs and waits for approval. Planning before the
first commit is not included.
