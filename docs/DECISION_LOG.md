# Decision log

The working record kept during implementation, newest sections mostly last. The
submission summary is [`DECISIONS.md`](../DECISIONS.md). Entries describe what was
true on their date and are not rewritten afterwards. Code comments that cite a
`DECISIONS` section by name refer to this file.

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
- **Dependency install scripts stay blocked** (owner approved). `allowScripts` denies better-sqlite3 and fsevents, and `strict-allow-scripts=true` fails an install that meets an unreviewed script. better-sqlite3 ships prebuilt binaries. Linux x64 counts as compatible only after a clean `npm ci` and the SQLite probe run there.
- **Batch branch:** M0 is on `m0-foundation`; the owner approved the M0 gate on 13 December 2026. Creating or merging into `main` still needs explicit authorization.

## Contract refinements to D14 (owner approved, 13 December 2026)

- Evaluation is a four-shape union keeping every D14 field, including the plan grant under an override, zero grants and `policyRevision`. Schemas do not replace semantic tests (M1).
- Added protocol codes: `route_not_found`, `forbidden`, `request_timeout`, `payload_too_large`, `unsupported_media_type`. A rejected request (403 `forbidden`) is not an entitlement denial (200, `allowed: false`); M3 implements its security behavior.
- Mutation errors carry `details.outcome`. `not_committed` only when rejection or rollback is confirmed; a timeout may be `unknown`, since it does not cancel a transaction. Clients treat missing, malformed, transport-level or unrecognized acknowledgements as ambiguous and never retry automatically (M4). Clients validate mutation responses with the route-specific schema; the generic `ErrorResponse` also admits read errors without `outcome`.
- Plan and override routes return their own entry types.
- Actors are fixed simulated identifiers, not names or authenticated identities. Besides identifier syntax, M2/M3 enforce the configured allowlist and reject empty, invalid or ambiguous values; an omitted header maps to null.
- Text rejects unpaired surrogates, keeps all other Unicode, applies code-point limits and is never silently normalized. M2 must also reject invalid UTF-8 request bytes rather than let decoding replace them.
- **Union serialization (settled in M2-T01):** Fastify's schema serializer costs more per evaluation response than `JSON.stringify`, which was judged negligible at 2,000 responses/s (an early timing that no committed script reproduces, so no figures are claimed). Kept: it also refuses a body with unexpected fields, which the error handler turns into the safe 500 envelope. No separate response validation pass.

## Seed fixtures sit beside the manifest (M1-T05, 13 December 2026)

The accounts that tests, the demo and the benchmark aim at (hot grant, its sharers and overrider, an unaffected control, one case per source and type) are returned by the generator next to the manifest, not inside it. Manifest format version 1 stays as the reference model reads it: the fixtures describe how to exercise the data, not what the database holds.

## M1 persistence choices (13 December 2026)

- **Evaluation query joins `plans`.** D13's example query does not, so an account pointing at a missing plan would read as a default denial. D13 requires invalid stored data to be an error.
- **Seed identity is a second migration** (`seed_metadata`, one row, written in the seeding transaction), leaving the approved first migration unchanged.
- **Startup compares the whole stored schema** (tables, indexes, triggers) with one built from this build's migrations, on a read-only connection, before opening for use.
- **`db:init` builds first**, then runs the compiled command, so it works on a fresh checkout after `npm ci`.
- **A failed run may leave the optional manifest.** Deleting it by path could remove another process's file, so cleanup is limited to the private build directory.
- **Startup requires the pinned seed identity.** The manifest digests for generator version 1 are constants; changing the generator means updating them and the version.

## M2 API and edit choices (13 December 2026)

- **A connection whose transaction outcome cannot be established is retired** (D16): it is closed, and later reads and edits fail with `storage_unavailable` even if closing fails. A lost acknowledgement after a successful commit is `unknown` but keeps the connection. Readiness reporting and recovery remain M3-T04.
- **Simulated actors** are `demo-admin-1` and `demo-admin-2`. The API port defaults to 3000; the host is fixed to `127.0.0.1`.
- **A broken connection is answered only when the answer cannot be mistaken for another request’s.** Otherwise it is closed and the client sees an unknown outcome. It is always destroyed, so nothing further on it runs and it cannot delay shutdown. A request that arrives while the server is closing is served rather than refused.
- **An unsupported `Expect` ends the connection:** the 417 is sent in response order and nothing later on that connection runs.

## M2 verification order (owner decision, 13 December 2026)

- **For M2 only, M2-T03 to T06 may build on a predecessor that has passed its checks and an independent review,** before the owner marks it Verified. The owner verifies them together at the M2 gate. This is an exception to `AGENTS.md` §2 and ends with M2. Risk accepted: a problem found at the gate may mean reworking later tasks.

## M2 gate (owner approved, 13 December 2026)

- **Go on the selected stack and architecture.** All six corrected short HTTP runs passed, and a 60-second rehearsal met the coverage minima. The numeric targets are final and durability settings unchanged; the minima are fixed for M5 (D7 amendment). Record: [evidence/m2-gate.md](evidence/m2-gate.md).
- **Coverage is a validity condition, not a result.** The checker accepts a trace with no overlap and the workload produces little, so the M5 runner must reject a run below the stated minima.

## M3 read and edit choices (14 December 2026)

Routine choices within D14 and O11, not owner decisions.

- **A badly percent-encoded query is refused** on administration and history reads, rather than searched for literally.
- **Account search** is one query for a name prefix or an exact ID; an empty search uses a separate query that walks the name index.
- **An edit refused before it could run reports `not_committed`,** including an edit to a path that is not a route. Where the refused bytes' method is not known, no outcome is given.
- **A listed account whose plan is missing is an error,** as on the detail read.

## M3 operational choices (14 December 2026)

Routine choices within D16 and D17, not owner decisions.

- **`SQLITE_CORRUPT` and `SQLITE_NOTADB` retire the connection,** from any read or edit; the process then reports not ready until restart. Busy, locked and I/O errors on reads do not.
- **Health routes** answer `{"status":"ok"}` (live) and `{"status":"ready"}` (ready), or the 503 envelope. Probes are left out of the load-run counters and are logged only when they fail.
- **Log lines** carry route template, method, status, duration, error code and edit outcome; successful management reads are logged by route template. Successful evaluations and health probes are omitted.

## M3 local access choices (14 December 2026)

Routine choices within D17, not owner decisions.

- **The allowed authority is the port actually listened on,** under `127.0.0.1` or `localhost`. An `Origin` must match the request's own `Host`; a development UI is accepted only when `ENTITLEMENTS_DEV_UI_PORT` is set.
- **Cross-site refusal covers everything except page routes** (matched routes outside `/v1` and `/health`), so that the UI stays linkable.
- **One content security policy and `nosniff` go on every response.**

**For M4-T01:**

- Proxy to `http://127.0.0.1:3000` with `changeOrigin: true`, and start the API with `ENTITLEMENTS_DEV_UI_PORT=5173`.
- Keep Vite's own allowed-host check: behind the proxy it is what stops DNS rebinding.
- Serve the single-page fallback from a route, not the not-found handler, or cross-site links to it get 403.
- The policy is `default-src 'self'`: the build must not rely on inline scripts, inline styles or `data:` URLs, or the policy needs an agreed change.


## M3 OpenAPI disposition

The owner approved cutting optional M3-T06. The shared schemas and HTTP response tests remain the API contract.

## M3 gate (owner approved, 14 December 2026)

- **M3 is passed** and M3-T06 (OpenAPI) is cut. It has had no Linux x64 run; the branch is not pushed.

## M5 plan and trace version 2 (14 December 2026)

Short plan for the Large tasks (AGENTS.md §2.2). Not an owner decision.

- **Order:** one independent agent completes the two checkers (M5-T04, then T03) while the lead builds the workload (T02) and process/failure tests (T01); then the report (T05), one independent review, the benchmark (T06), final integration (T07) and audit (T08).
- **Trace version 2**, fixed before both sides build:
  - header `version: 2`;
  - each request adds `phase` (`warmup` or `measured`), `cacheControl` (the response header or `null`) and, when there is no usable response, `failure` (`queue-full`, `deadline`, `transport` or `malformed`); a `seq` is unique across both phases;
  - a new `initial` record after the header: `historyCount` and every current policy row, read from the database before the first request;
  - the `final` record adds `apiHistory`, the exact bodies of every `GET /v1/history?limit=100` page read after the last request, in the order fetched, and `window`, the measured window's `start` and `end`.
- **Ownership:** the checker agent has `benchmarks/checker/`, `tests/checker/` and additions to `tests/reference/`; the lead has `benchmarks/load/`, `tests/concurrency/`, `tests/failure/` and the root scripts.
- **Added while building:** `method` may be `POST` (removals). `final.history` rows carry the stored `at`, which the API must repeat, and each planned arrival carries the `actor` it must be sent as.
- **Where the fixed minima apply (lead reading, after review):** to the acceptance run, as the D7 amendment words it. Every other run with edits requires at least one affected read overlapping each edit kind, including at correctness-only rates.
- **Event order (second review):** requests carry `startEvent` and `endEvent`, so equal timestamps keep their real order. Unexpected failures now invalidate a run, as O23 says, and `--judge` re-checks are written to `recheck.*` and claim nothing new.
- **Load client, departing from O23's named client:** a `node:http` keep-alive agent instead of Node `fetch`. It caps connections at the in-flight limit plus the writer and closes idle ones at 4 s, below the server's 5 s; with `fetch` neither is settable without adding Undici as a dependency.

## M5-T06 checkpoint experiment (14 December 2026)

Routine choices within O25, not an owner decision.

- **Where it runs:** the real app in its own process with automatic checkpointing off, so the WAL accumulates; one `PASSIVE` checkpoint, the kind SQLite runs automatically, is then requested on the server's own connection half way through 4 s of reads at 2,050 a second.
- **Sizes and patterns (corrected after audit):** 240 and 1,200 edits, each to one row and spread over many accounts, five trials each, interleaved with controls that skip the checkpoint. An automatic checkpoint runs at 1,000 WAL frames (about 240 one-row edits), but writes each changed page only once, so the report gives the distinct pages too.

## M4 gate (owner approved, 14 December 2026)

- **M4 is passed** with no UI or browser scope cut, including the review fixes in `0e31beb`. Neither M3 nor M4 has had a Linux x64 run; the branches are not pushed.

## M4 shell choices (14 December 2026)

Routine choices within D15 and D17, not owner decisions.

- **One page route serves the built UI:** files under `assets/`, otherwise `index.html`. Addresses under `/v1` and `/health` are never answered with a page.
- **`npm start` runs the API, which serves the UI** from `apps/web/dist`. If it is not built, the server warns and serves the API only.
- **Browser tests are a separate command,** `npm run test:e2e` (first named `test:browser`), against a throwaway database. Adding them to CI is left to M5-T07.
- **The browser checks every response against the shared schema** with TypeBox's interpreting `Value.Check`, which needs no `eval` under the security policy.
- **An edit is unknown unless the server confirms it either way.** A refusal counts only with a matching status and `details.outcome: "not_committed"`. A success must also match the submitted value or effect and the revision rules, and redirects are refused. A conflict or unknown outcome marks results elsewhere on screen as possibly stale.
- **Unsaved drafts are kept through failures but not through navigation.**
- **The account page shows each plan grant beside the override,** as stored data, so a revocation can be told from a plan that does not grant. The page never works out what the account gets; only the check does.
- **The check page forgets its result on leaving,** and marks one out of date if a policy change is learned of while it is shown.

## M5 gate (owner approved, 14 December 2026)

M5 is passed: the core is verified against a 60 s acceptance run on the reference
Mac, independent checking and audit, a clean checkout and CI. Accepted limits: one
machine; edits touched two entries; no automatic checkpoint during the run; no
override edit was observed from both sides by overlapping reads; Chromium only; no
screen-reader trial. The written test strategy, reviewer README and release steps
are M6. The CI result is as reported by the owner. Nothing is merged.

## Owner fixes after trying the app (14 December 2026)

Eleven changes the owner asked for. Product choices are the owner’s; the notes on
how are routine choices within D14 and O13.

- **The server says what each account gets.** `GET /v1/accounts/{accountId}` now
  returns `current` for every capability, decided by the check’s own resolver
  from one statement. This replaces the M4 choice that only the check answers
  that question, and keeps its reason: the page still never evaluates policy.
- **The identity picker starts on the first configured identity** and no longer
  offers None. It is still a label, not a sign-in (D3). Saving waits until the
  list has loaded, so that no edit from the screens goes unnamed.
- **The plan grant is shown only beside an override;** without one, the current
  value already says what the plan gives.
- **Screens:** title, “Admin:” label, tabs, a coloured header, cards with a
  Granted, Not granted or Revoked badge, account results without “Select”, a
  two-column check page with no capability list until an account is picked, and
  plainer wording for “Current value” and the result’s age.

## Plan descriptions, demo data and the check result (14 December 2026)

Asked for by the owner.

- **Plans have a read-only description**, saying who the plan is for rather than
  listing features, so that it stays true when grants are edited. It is stored
  beside the name (migration 003) and is not policy.
- **The demo seed is written by hand** so that each plan gives at least what the
  one below it gives, and overrides add to or take from the account’s plan.
  Account 6 still shows every kind of case on one account. Free gives three named
  users and no monthly exports; the zero grant is account 7’s export override.
- **Only the demo’s generator version moved (to 2).** The acceptance seed is what
  the benchmark runs on, and its bytes are unchanged.
- **The check result leads with the resolved value** in large type, then why.

## Optional work chosen (14 December 2026)

After approving M6 the owner chose S3, then B1 as a private cloud server on the
AWS free plan, reached through a secure tunnel, with the application still
listening only on the server itself. S1 and S2 were not chosen. The owner then
approved S3 (M7-T01) and the B1 design wording: O19–O20 amended (design v0.8.7),
so M7-T03 is decided and M7-T05 is under way. The old line against exposing the
local app by port forwarding now names the SSH tunnel as its one exception.

## Account search matches anywhere (14 December 2026)

Trying the app, the owner could only find an account by the start of its name or
its complete ID. Search now matches text anywhere in either, ignoring ASCII case
(design v0.8.8). It can no longer stop early in the name index: on 100,000
synthetic rows in memory, a term matching almost nothing took about 9 ms, which
holds up that one server process for as long. To show “page x of y” the list
now also carries the total, so a search counts the matches in a second such scan.
The benchmark does not search.

## No Edit on a plan’s yes/no grant (14 December 2026)

Such a grant has one value, so Edit opened a form whose Save could change
nothing. The owner asked for it to go (design v0.8.9). Review then found that
after adding the grant, keyboard focus landed on Remove, so holding Enter added
and removed it. Focus now stays in the row without choosing a removal.

## Stretch ideas (not planned)

- **Plan changes in an account’s history.** Today an account’s history lists only
  changes to its own overrides. It could also list a change to its plan’s grant,
  marked with the plan, but only if the account had no override for that
  capability at the time, so that every entry shown changed what the account got.
  It can be derived from the existing history; the server would have to filter and
  page it, and D14 would need amending. Kept as it is for now (owner, 14 December
  2026).
