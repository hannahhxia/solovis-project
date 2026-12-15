WORKING DESIGN / v0.8.2 (complete core design; single-plan scope reaffirmed)

Solovis Entitlements Service

Technical design — core design selected; implementation pending

12 December 2026 \| D1–D12 agreed in reconciliation; D13–D19 selected under delegated design authority; final independent review completed; targeted amendments incorporated

Purpose: the single canonical technical design. It consolidates the ChatGPT design (v0.5) and the parallel Claude design using the agreed reconciliation decisions. It completes the core design under delegated authority, with final review amendments incorporated, subject to implementation evidence; it does not report implementation results. The canonical `REQUIREMENTS.md` is the sole authoritative source of project requirements, requirement identifiers and acceptance criteria. Decisions below are our design choices, not additional requirements from Solovis.

## Requirements baseline

| ID | Canonical requirement name |
|---|---|
| R1 | Plan grants and account overrides |
| R2 | Fast, consistent evaluation under load |
| R3 | Submission |
| R4 | Typed benefits |
| R5 | Explainable evaluation API |
| R6 | Safe edits and change visibility |
| R7 | Admin interface |
| Q1 | Testing and runnable evidence |
| Q2 | Code quality and development process |
| S1 | Time-based entitlements (optional stretch) |
| S2 | Evaluation during outages (optional stretch) |
| S3 | Agreement across instances (optional stretch) |
| B1 | Cloud deployment (optional bonus) |

Acceptance criteria remain in `REQUIREMENTS.md`. Design coverage is not implementation compliance: every applicable acceptance criterion must be verified through an automated test, documented repeatable demonstration, or artifact inspection, as appropriate. S1–S3 and B1 are optional; deliberate scope cuts are explained in `DECISIONS.md`.

## D1 — Entitlement precedence \| Agreed

Default deny. A customer inherits plan grants unless a single account override for that customer-capability pair exists. A grant override replaces the plan grant; an explicit revoke denies access regardless of the plan. Removing the override restores inheritance from the current plan. Redundant overrides are allowed and retained, preserving explicit administrative intent after plan changes.

## D2 — Typed benefits \| Agreed

Use explicit grant/revoke semantics: plans contain grants only; overrides contain either a grant with a typed value or a revocation without a value. Access follows the effect, not value truthiness. Overrides replace values completely rather than applying arithmetic or conditional rules.

| **Grant type** | **Valid value**                                                       |
|----------------|-----------------------------------------------------------------------|
| Boolean        | true; false is represented by revocation or absence of a grant.       |
| Integer        | Integer from 0 through 2^53 − 1 inclusive (`Number.MAX_SAFE_INTEGER`), including zero; reject fractions, negatives and unsafe integers. |
| Enum           | A member of the capability’s defined, unordered enumeration.                     |

A zero-valued grant is allowed; denial returns a null benefit value. Capability definitions own type and value constraints. Enum tiers have no implicit ranking or comparison semantics. Usage metering, quota enforcement and arbitrary expressions are out of scope. Integer values use strict safe-integer validation, with exact round-trip tests across SQLite, JavaScript and JSON. Unlimited values are deferred.

01 / DOMAIN & API

# Domain boundaries and evaluation

## D3 — Domain and administrative scope \| Agreed

A customer/account represents an institutional tenant, not an individual employee. Each customer has exactly one plan; multiple customers can share it. Capabilities are defined independently of plans, and overrides may grant a capability absent from every plan. Capability definitions, plans and customers are prepopulated; the runtime does not change customer assignments or capability definitions.

**Plan membership — owner-confirmed.** Retain exactly one plan per account (Option A), consistent with the brief’s singular-plan framing. Multiple non-conflicting plans and fully composable plans were considered but deferred: overlapping numeric limits would require explicit aggregation rules (e.g., maximum, sum or priority), and unordered enum tiers have no inherent winning value. A single plan keeps evaluation, explanations, administration and independent verification straightforward. If future product needs justify multiple memberships, introduce an account-plan junction table and explicit aggregation semantics, then revise the resolver, contracts and verification together. Account overrides remain the mechanism for customer-specific exceptions in core. Record this trade-off in `DECISIONS.md`.

| **In scope**                                                                | **Deferred**                                                                  |
|-----------------------------------------------------------------------------|-------------------------------------------------------------------------------|
| View plans and grants; add, change or remove individual grants.             | Plan, customer and capability creation/deletion.                              |
| View customers, their plans and overrides; add, change or remove overrides. | Customer plan reassignment, bulk edits, billing and subscription integration. |
| Evaluate customer/capability pairs; view persistent policy history.         | Individual user permissions and enterprise IAM.                               |

The institutional-tenant framing is an agreed design assumption, not a verified statement about Solovis’s internal licensing architecture. Core is a trusted local demonstration using synthetic data. Simulated "acting as" administrator identities from a fixed list are used to attribute edits and to demonstrate competing saves. They are explicitly labeled unauthenticated in the UI, history and documentation, and are never presented as authenticated identities. Appropriate access controls must be established before any external exposure; real authentication is outside core scope.

## D4 — Evaluation API semantics \| Agreed

| **Scenario**                                   | **Behavior**                                   |
|------------------------------------------------|------------------------------------------------|
| Known customer and capability; override exists | Use override (grant or revoke).                |
| Known entities; no override                    | Inherit plan; deny by default if grant absent. |
| Unknown customer or capability                 | Not-found error, not a policy denial.          |
| Malformed input or invalid edit                | Validation error.                              |
| Stale management edit                          | Conflict error.                                |
| Unable to evaluate authoritative policy        | Service error; callers should fail closed.     |

Denials are successful business outcomes. The canonical explanation is structured and machine-readable: plan identity, underlying plan grant (or absence), applicable override (or absence), and determining source (plan, override or default). Include allowed and resolved value; denied values are null. The UI formats a human-readable explanation from the same response. Include the underlying plan grant even when an override wins to make redundant overrides visible. Keep administrative metadata (mutation reasons and actor identities) out of ordinary evaluation explanations; management and history response fields are selected in D14.

HTTP status codes and exact field names/endpoints are selected in D14; earlier 200/404/409 examples illustrate intended REST semantics rather than a finished contract. Every successful evaluation response, including a valid denial, includes the current history-based policy revision (D6). Error responses need not include a revision. Actor identities and mutation reasons are never included in ordinary evaluation responses.

02 / MUTATION & CORRECTNESS

# Safe edits and consistency

## D5 — Administrative edits and history \| Agreed

An edit affects a single plan-capability grant or customer-capability override. Backend validation is authoritative: validate references, capability type, permitted enum values and non-negative integer constraints; reject values on revocations and duplicate entries. Redundant overrides and revocations of ungranted capabilities are valid.

Use optimistic concurrency control with per-entry tokens. An entry's token is the change-history ID of its last modification; committed history IDs are strictly increasing and never reused. IDs need not be contiguous; IDs from rolled-back transactions need not be reserved. Initial seeded policy carries revision 0. Admin reads return a token; edits compare the expected token atomically with the current entry. Stale edits fail with a conflict, without changing policy. Unrelated entries should not have logical version conflicts; database lock contention is a separate concern. UI should prompt review of the latest value rather than silently retrying a stale edit. Prevent competing creates from silently overwriting one another and reject stale updates or deletes of existing entries, including after deletion and recreation (avoid token reuse). A conditional create succeeds if the entry is currently absent, even if an intervening create/delete cycle occurred; the design intentionally does not detect that cycle, and uses no tombstones or absence generations. Existing-entry delete/recreate protection, stale-overwrite protection and uniqueness constraints remain mandatory guarantees.

Persist append-only history for successful policy-changing edits: change ID, UTC timestamp, entity and capability, operation, before/after policy state, optional reason, and the simulated actor identity when supplied (nullable; unauthenticated, see D3).

Allow one optional mutation reason for any successful policy-changing plan grant or override edit (including removal), stored only in its history entry. Do not persist a separate current override justification or contract/ticket reference in core policy. The original justification can be inspected through history. A reason alone does not change policy, advance its token or create a history entry. Field constraints are selected in D13/D14.

Policy mutation and history entry commit together or roll back together. No-op saves succeed without history; creating/removing a redundant override is a real policy change. Validate the concurrency token even for a no-op save. Confirmed rejected or rolled-back edits are not recorded in core history; a committed edit whose acknowledgement was lost retains its history entry. Automated rollback is deferred.

Expose no API or UI operations to modify or delete history. Database triggers reject UPDATE and DELETE on the history table. Integration tests verify both the application-level boundary and the triggers. Do not claim tamper-proof history against direct database access.

## D6 — Strong consistency \| Agreed

| **Timing or invariant**               | **Guarantee**                                     |
|---------------------------------------|---------------------------------------------------|
| Evaluation overlaps an edit           | May see either old or new committed state.        |
| Evaluation begins after edit succeeds | Must see that edit or a newer committed state.    |
| Decision, value and explanation       | All derived from one coherent committed snapshot. |
| Invalid, rejected, rolled-back or uncommitted edit | Must not become visible to evaluations. |
| Unknown write outcome (e.g., acknowledgement lost) | May have committed or rolled back; never a partial policy/history update. |
| Separate administrative requests      | No atomicity guarantee across multiple requests.  |
| Authoritative policy unavailable      | Return service error in core mode.                |

Retain linearizability as the intended guarantee for individual successful evaluation and policy-edit operations: their observed results must admit a legal sequential ordering respecting real-time precedence. Each evaluation resolves one coherent committed state during its request. Separate administrative requests are not an atomic batch. An ambiguous acknowledgement is not proof of rollback; client recovery and no automatic retry are selected in D16 (O16). This is a design guarantee, not a tested result.

Lightweight policy versioning: there is no separate global counter or policy-state table. The current policy revision is the highest committed change-history ID (0 for the initial seeded policy). Every successful evaluation (including a valid denial) reads it from the same committed snapshot as its policy inputs and returns it with the decision. Error responses need not include a revision. Per-entry tokens prevent lost administrative updates; they are not checked on entitlement reads. Verification must check semantic correctness and real-time ordering. Matching a response to its reported revision is not, on its own, proof of linearizability. History-based replay with an independent reference model is selected in D18. Verification also confirms that committed history matches the intended mutations. Evidence must reject impossible combinations, stale responses after completed writes and histories with no legal real-time-respecting ordering within the tested workload, not merely match each response to any previously valid state. The oracle and workload verification strategy are selected in D18 (O25–O26); revision exposure is resolved in O24.

03 / WORKLOAD & SCOPE

# Performance and stretch goals

## D7 — Benchmark expectations \| Agreed

Use a read-dominated synthetic workload, not a claim about Solovis production traffic. The 100,000-account workload is the sole R2 acceptance benchmark. Maintain sparse storage rather than materializing all 5 million possible customer-capability combinations. Smaller fixtures are for functional tests or exploratory feasibility without acceptance targets.

| Metric | Acceptance workload |
|---|---|
| Customers | 100,000 |
| Plans / capabilities | 5 / 50 |
| Plan grants / overrides | 125 / 20,000 |
| Evaluations / second | 2,000 |
| Policy edits / second | 1 |
| p50 / p95 / p99 latency | ≤5 / ≤10 / ≤20 ms |
| p99 optimization goal (aspirational) | Under 10 ms |
| Duration / failures | 60 sec / zero |

Zero incorrect decisions/explanations and unexpected request failures. Performance targets are provisional until early feasibility measurements; not production SLAs. Zero incorrect decisions/explanations remains a correctness requirement of the chosen design, not a negotiable performance target. The sub-10-ms p99 optimization goal is aspirational, not a release gate. Justify and document any target changes against workload, environment and engineering trade-offs, and establish final acceptance targets before final verification; do not retroactively redefine success.

Measure real HTTP end-to-end latency on a documented local machine. Use deterministic data and configurable traffic; include hot entries affected by edits, not only random requests. Distinguish three stages: (1) an early, small feasibility benchmark after stack selection and minimum concrete data/query design; (2) the sustained mixed-load acceptance benchmark; (3) optional exploratory stress/optimization tests. Targeted controlled concurrency and failure tests supplement, not replace, the acceptance benchmark. The sustained benchmark must include both plan and override edits and check every evaluation decision, resolved value and complete explanation against the D6 guarantee using independent verification, not sampling or the production resolver as the sole oracle. Document reproducible commands, workload, measured setup, concurrency, edit distribution, actual achieved throughput, latency percentiles and request/failure accounting. Harness and methodology are selected in D18 (O23–O26). Do not claim success without evidence.

### D7 amendment — Final targets and benchmark validity minima (13 December 2026) | Owner approved

Approved by the owner at the M2 gate. Evidence: [docs/evidence/m2-gate.md](docs/evidence/m2-gate.md).

The throughput and latency numbers above are unchanged and are now final, superseding "provisional". The reference machine is MacBookPro18,1 (Apple M1 Pro, 16 GiB, macOS 14.4.1, Node 26.15.0, SQLite 3.54.1); record the power source on every run.

The minima below are fixed for the M5 acceptance run. A run below any of them is invalid evidence, not a pass. Changing one needs the owner, before the run it applies to.

An affected read of an override edit is a successful read of that account and capability. For a plan edit, it is a successful read of that capability for an account on that plan whose decision does not come from an override. Count only checker-validated evidence. Overlap means that the dispatch-to-completion read interval intersects the write interval. Count each read at most once per edit kind. Count only real changes acknowledged with 200 or 201.

| Minimum for a 60-second measured run | Purpose |
| --- | --- |
| Every acknowledged edit has at least 50 affected reads completed in the second before dispatch and 50 affected reads started in the second after acknowledgement, with the latter reporting the edit revision or newer | Require coverage on both sides of every acknowledged edit |
| Each edit kind has at least 10 distinct overlapping affected reads across at least 3 distinct edits with overlap | Keep one slow edit from satisfying the entire overlap floor |
| Each of the 12 valid type × source × outcome combinations has at least 10 reads | Require coverage beyond the common outcomes |

The before/after windows are clipped to the measured window. Edits start at nominal half-second offsets, so the first and last windows may be shorter than one second. Apply the same counts to those windows. Do not borrow warm-up reads or reads that start in drain. The overlap floors test workload exposure. They cannot establish that a single edit was observed from both sides of its revision. Report the per-edit distribution and use controlled M5 process tests to demonstrate that transition.

## D8 — Stretch scope \| Agreed, as refined by D10 and the outage amendment

| **Goal**                       | **Priority and boundary**                                                                                                                                                       |
|--------------------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| S3 — Agreement across instances | Preferred first stretch. Independent processes share authoritative storage; identical results for same committed state. Overlapping updates may produce different valid states. |
| S2 — Evaluation during outages | Reassess after core and S3. Direct database evaluation cannot tolerate storage outages; snapshot evolution is an option, not a commitment.                                      |
| S1 — Time-based entitlements | Deferred. Historical/effective time semantics and scheduling add significant domain complexity.                                                                                 |
| B1 — Cloud deployment | Optional after core and preferred stretch; assess independently of S2 based on remaining time, risk and demonstration value. Require reproducible IaC if attempted.                                                                                               |

Complete and verify core first, then prioritize S3. Reassess S2 and B1 independently afterward; neither is a prerequisite for the other. Finishing after verified core and S3 is a valid outcome. S1 remains deferred. Document actual stretch/bonus scope cuts in `DECISIONS.md`.

### D8 amendment — Outage safety and policy freshness | Agreed

Core behavior remains unchanged: evaluation requires authoritative storage and returns a service error if it cannot evaluate; callers should fail closed. S2 remains deferred until the core application and benchmarking are complete. Do not introduce snapshots or freshness tracking in the core implementation.

If S2 is pursued, define a meaningful management-layer or storage-layer outage scenario and its duration and latency expectations. For storage-outage serving, apply the following design boundaries:

- Reject indefinite serving of potentially stale policies. Serving a last verified policy is permissible only within an explicitly defined and justified safety boundary.
- Reject administrative writes during a storage outage; do not acknowledge uncommitted changes.
- Clearly identify degraded evaluation responses and their freshness. Distinguish time since the policy was last verified as authoritative from time since the policy last changed.
- Define the maximum tolerated staleness, behavior at the cutoff, and handling of grants and revocations before implementing S2. No numerical cutoff is agreed yet.
- Reconcile with authoritative storage before resuming normal operation. Define behavior for ambiguous commits, cold starts during an outage and coordination with other instances if relevant.

Rationale: commercial entitlements may carry contractual, operational, compliance and security consequences; stale grants cannot be assumed to represent only billing risk. Any departure from the normal strong-consistency guarantee must be explicit, limited to the documented degraded mode, and verified by runnable evidence. The existing direct-read architecture and S3 priority are unchanged.

04 / ARCHITECTURE

# Constraints and selected architecture

## D9 — Technical constraints \| Agreed

Core runs locally without Docker or external infrastructure. Use one authoritative durable store; short atomic writes and coherent deterministic reads; static capability definitions and plan assignments; synchronous, read-only evaluation without persistent per-evaluation writes. Keep policy retrieval separate from resolution. Externalize application port and database location; initialize schema reproducibly. Generate sample and benchmark data deterministically from a fixed, documented seed. Use UTC for persisted and exchanged timestamps; display formatting is a UI concern. Docker and external databases are justified only by a stretch goal or measured limitation; no multi-database portability framework.

## D10 — Modular monolith, direct database evaluation \| Agreed

One deployable application with an admin UI, evaluation API/module, management API/module and persistence boundary. Start with embedded relational storage and direct indexed reads; no application-level policy cache. Prefer a single indexed, parameterized SELECT per evaluation to retrieve coherent inputs and the current policy revision (D6), distinguishing unknown customers and capabilities from absent grants or overrides. A short consistent read transaction is an alternative only if needed. A pure deterministic resolver receives an input object containing customer/plan, capability, grant and override, then returns the decision and explanation without I/O or mutable shared state.

Evaluation: validate identifiers → read coherent policy inputs → resolve → return decision and explanation. Management: validate request and access → acquire a write transaction (prefer SQLite BEGIN IMMEDIATE) → enforce expected per-entry token and data-dependent semantic constraints → append history and mutate policy atomically (D13) → commit → acknowledge success. Keep transactions short and bound lock waits; synchronous SQLite lock waiting can block the Node event loop. Initial timeout settings and error behavior are selected in D16; tune only with evidence.

| **Alternative**        | **Trade-off / decision**                                                                                                                                          |
|------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| A: direct DB reads     | Selected. Simplest consistent read/write path, easy same-host multi-instance agreement. Storage is required for evaluation; benchmark latency remains unverified. |
| B: immutable snapshots | Deferred. Fast memory reads and possible S2, but commit/publication, initialization, recovery and cross-instance coordination add complexity.                     |
| C: selective caching   | Deferred. Static data may be safe to cache if justified; mutable cache can produce stale or mixed policy states.                                                  |
| Separate services      | Rejected for core. Logical boundaries suffice; separate deployments add operational overhead.                                                                     |

Optimization order: benchmark A early; investigate measured bottlenecks; optimize query shape, indexes, connection handling and transaction duration; only then consider static caching, snapshots or external storage. Stop escalating when targets are satisfied.

S3 can be demonstrated using independent processes with a common local database on one host; edits need not stop for the entire test. Verify equal results on unchanged state and visibility of completed writes across instances. Same-host agreement is not evidence of multi-host horizontal scaling. If B is adopted later, preserve the pure resolver and contracts but redesign publication/write/recovery coordination and rerun S3 tests.

05 / STACK & NEXT STEPS

# Technology and remaining decisions

## D11 — Language \| Agreed

TypeScript for both backend and frontend to reuse domain types, API contracts and validation schemas and improve full-stack development efficiency. Prefer a strongly typed grant/revoke model. Go was considered for performance and deployment simplicity; TypeScript was selected for reuse. Node/SQLite performance must be measured early.

## D12 — Technology stack | Agreed (Phase 4)

Technology choices O01–O05 are agreed. Dependency installation compatibility, benchmark feasibility and implementation behavior remain unverified. These are design selections, not implementation results. Revisit them if compatibility checks or measured limitations warrant a documented change.

| Layer | Selected technology |
|---|---|
| Runtime / HTTP | Node.js 26 LTS (candidate exact pin 26.15.0, subject to compatibility and security verification); Fastify v5; REST/JSON over HTTP(S). |
| Storage / access | SQLite WAL; better-sqlite3; direct parameterized SQL; no ORM. |
| Shared contracts | TypeBox, official Fastify TypeBox type provider, Ajv-based request validation, inferred TypeScript types. |
| UI | React + TypeScript, Vite, Tailwind CSS, React Router (declarative mode), typed native fetch and React local state. |
| Repository | npm workspaces; ESM; apps/api, apps/web, packages/shared; one root lockfile. |
| Verification | Vitest, fast-check, Fastify inject(), real temporary SQLite files, selective React Testing Library, Playwright (Chromium initially), V8 coverage reporting. |
| Quality / release | Strict TypeScript, ESLint + typescript-eslint, Prettier, GitHub Actions; common root verification commands; no Docker required for core. |

### O01 — Runtime and HTTP framework

Choose Fastify for integrated schema validation and response serialization, structured logging, plugin/lifecycle support, in-process HTTP integration testing through `inject()`, and low-overhead HTTP handling. Express requires more separately assembled infrastructure; Hono's multi-runtime portability adds little value here; NestJS and raw Node HTTP would add unnecessary framework or implementation overhead. Use REST/JSON rather than GraphQL, gRPC or tRPC; retain language-neutral, inspectable integration contracts. API routes and status codes are selected in D14 (O10).

Pin a supported Node.js runtime in `.nvmrc`, declare the supported runtime in package engines, use the same pin in CI, record the npm version, commit the lockfile, and install with `npm ci`. Node.js 26 LTS and Fastify v5 are the selected release lines; 26.15.0 remains the candidate pin; the official Node release index lists this LTS release (https://nodejs.org/en/blog/release, checked 2026-12-12). Actual dependency installation, security review and compatibility remain unverified; confirm the supported patch before implementation. Fastify framework benchmarks do not establish application performance.

Plain HTTP is permitted only on loopback for local development/reviewer execution by default. Require HTTPS for externally accessible production endpoints, and TLS on internal connections crossing untrusted network boundaries. D17 (O19–O20) selects local safeguards; external authentication/authorization and provider-specific deployment remain conditional on external deployment. Use real HTTP(S) requests rather than `inject()` for performance evidence; report whether TLS overhead is included. Transport security is a design choice supporting R6/Q2, not a new canonical requirement.

### O02 — Database and storage driver

Use a persistent local SQLite file in WAL mode. Same-host independent processes may access it through independent connections. WAL enables concurrent readers and a writer, but writes are serialized; it is not a multi-host shared database solution. The read-heavy D7 workload and local reviewer setup justify embedded storage over PostgreSQL. PostgreSQL remains an alternative if measured contention, workload growth or multi-host deployment warrants it; do not build multi-database portability infrastructure.

Select `better-sqlite3` for its established synchronous API, prepared statements and transaction helpers. Consider `node:sqlite` as a fallback if installation portability or compatibility warrants it; do not implement both. Verify the selected driver's native binaries on macOS ARM64 and Linux x64, and verify the embedded SQLite release includes relevant concurrency/WAL fixes (including the WAL-reset fix). No installed driver or embedded engine version has been verified yet.

Use direct parameterized SQL and reusable prepared statements within the persistence boundary, with typed row mapping. Prefer this over Drizzle or Prisma for query transparency and explicit transaction control in a small data model. Use version-controlled SQL migrations, enable foreign keys on every connection, enforce appropriate uniqueness/check constraints, and select indexes from actual access patterns. Prefer a fresh single-query coherent evaluation snapshot (D10); use short explicit transactions, preferably BEGIN IMMEDIATE for writes, with policy and history committed atomically. Bound lock waits; document synchronization/durability settings so acknowledged edits are preserved under the stated failure assumptions. Do not weaken durability silently to improve performance. Tables and initial indexes are selected in D13; initialization in D15; timeouts, checkpoint and synchronization settings in D16/D17.

Synchronous database work and lock waiting can block the Node event loop. Run a small representative real-HTTP feasibility benchmark after the minimum concrete data/query design is available, measuring throughput, latency, concurrent edits, event-loop delay, query plans and independent-process contention. This is not the final R2 benchmark. Diagnose measured bottlenecks before considering external storage, worker pools or caches. No mutable policy cache initially.

### O03 — Shared contracts and validation

Use TypeBox schemas in `packages/shared` with inferred TypeScript types, Fastify's official TypeBox type provider and its Ajv-based JSON Schema validation. TypeBox aligns with Fastify's schema-driven validation/serialization; Zod is a credible alternative but adds a different integration pipeline. Avoid independently maintained TypeScript interfaces and duplicate JSON Schemas. Pin mutually compatible library versions later.

Use three complementary validation layers:

- Structural: enforce required fields, exact JSON value types, allowed properties and grant/revoke shape; reject malformed policy intent instead of silently coercing values, dropping unexpected fields or filling defaults in JSON bodies. Document any deliberate transport normalization (e.g., parsing query strings). Configure Ajv body validation explicitly with `removeAdditional: false`, `coerceTypes: false`, and `useDefaults: false`; disallow unknown properties in every object/union branch. Validate path/query parameters as strings with patterns and parse explicitly, rejecting duplicate query parameters before normalization. Required negative tests: unknown body property, numeric string, boolean string, grant/revoke union body with mixed-branch fields, and duplicate query parameter. Verify the installed Fastify configuration rather than assuming defaults (https://fastify.dev/docs/latest/Reference/Validation-and-Serialization/).
- Domain: authoritative backend validation of capability-specific value types/enum membership, entity existence and other semantic constraints. Validate state-dependent rules and expected concurrency tokens within the appropriate transaction. The UI may validate for usability but is never authoritative.
- Persistence: database constraints and atomic transactions safeguard stored invariants.

Represent grant/revoke effects using discriminated unions consistent with D2; zero is a valid numeric grant, boolean grant value is true, and revocation has no value. Numeric benefit bounds are resolved in D2 and O07; wire contracts are selected in D14 with final review amendments (O10). Shared package contains API schemas, inferred types, error contracts, domain primitives and pure structural utilities; no database, authentication, server configuration, React component or authoritative policy retrieval dependencies. Do not run the authoritative resolver in the browser.

Define request and response schemas. Use schema-driven response serialization as a contract and exposure boundary; do not treat serialization as comprehensive validation. Verify actual serialized responses against contracts and domain invariants in tests. No extra runtime response-validation pass on the evaluation hot path initially. Exclude administrative reasons and actor identities from ordinary evaluation responses (D4). Generate OpenAPI from existing route schemas with `@fastify/swagger` if straightforward and accurate; Swagger UI is optional, no duplicated handwritten specification or generated SDK initially.

### O04 — Frontend stack

Use a React/Vite client-side SPA with TypeScript, Tailwind CSS and lightweight reusable UI primitives. Use native controls where sufficient; selectively adopt accessible library components (e.g., shadcn/ui) if they save meaningful implementation effort. No extensive design system or mandatory component library. React Router in declarative mode provides direct navigation and browser history. Search/pagination are selected in D14 (O11); routes, form behavior and workflows in D15 (O13). Next.js/SSR and separate frontend deployment add capabilities or infrastructure not needed here; Vue and plain CSS were credible alternatives.

Use React local state, URL state for navigation where appropriate, and a shared typed native fetch client with focused hooks for server data. No global state library initially. Consider TanStack Query only if repeated data-fetching, cancellation and invalidation logic justifies it. Backend responses are authoritative; do not independently evaluate policy in the UI, persist a browser policy cache or introduce real-time collaboration.

Use pessimistic mutation presentation, distinct from optimistic concurrency control: do not display an unconfirmed edit as committed. Submit the expected token, prevent duplicate submission from the same form while saving, refresh affected authoritative policy/history after success, and preserve drafts on validation failures or conflicts. Present latest policy and require review on stale tokens. For ambiguous outcomes do not assume rollback or blindly retry; reconcile first. Distinguish confirmed save with refresh failure from a failed save. Prevent out-of-order responses from replacing results for a newer selection; clear or label known-stale evaluation results rather than representing them as current. Previously fetched results are point-in-time decisions, not a promise of continuous freshness. New evaluations must reach the authoritative backend; avoid browser/intermediary response caching (no-store as selected in D14). Detailed workflows and recovery mechanisms are selected in D15–D16 (O13, O16).

Aim for clean, consistent and keyboard-accessible interfaces, associated labels, meaningful loading/empty/error/success states, and text as well as color for status. Clearly distinguish grant, revoke and remove override. These are proposed quality practices supporting R7, not new canonical acceptance criteria; usability/accessibility remain unverified.

Development: loopback-bound Vite and Fastify servers, with Vite proxying API requests explicitly to `http://127.0.0.1:<api-port>` (not localhost DNS). Reviewer/production: build static UI assets and serve them via Fastify (`@fastify/static`) alongside the REST API in one application and browser origin. Ensure SPA route fallback does not swallow unknown API routes; verify direct browser navigation and API error behavior. Same-origin does not replace authentication/authorization or other security controls (Phase 8).

### O05 — Repository, testing and quality tooling

Use npm workspaces with one lockfile and consistent ESM. High-level layout: `apps/api`, `apps/web`, `packages/shared`, root `tests/` for cross-package/browser/independent-process workflows, `benchmarks/` for load and concurrent correctness evidence, and `.github/workflows/` for CI. Keep package-specific tests close to implementation. No Nx, Turborepo or separate repositories; internal module boundaries are selected in D15 (O12).

| Tool | Responsibility |
|---|---|
| Vitest + fast-check | Unit/integration and property-based tests, including pure resolver invariants. |
| Fastify inject() | In-process HTTP contract/integration tests, not network performance evidence. |
| Real temporary SQLite files | Schema constraints, transaction/rollback and persistence checks; use independent processes where needed. |
| React Testing Library | Selective component behavior; avoid duplicating every browser test. |
| Playwright | Required real-application browser workflows; Chromium initially; traces for diagnosis. |
| V8 coverage | Inspect testing gaps; prioritize resolver branches and critical invariants, not arbitrary global coverage percentages. Coverage policy is selected in D18 (O28). |

Resolver property tests should cover override precedence, inheritance, default denial, determinism, zero-valued grants, revocation, value preservation and explanation consistency. Verify account isolation with distinct customers sharing a plan. Do not substitute mocked persistence for actual transaction evidence. Use independent processes in concurrency tests to avoid single-process serialization masking contention. Acceptance-criterion/evidence mapping, failure injection and test strategy are selected in D18.

Use strict TypeScript, including `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, and `forceConsistentCasingInFileNames`. Use ESLint with typescript-eslint recommended type-checked configuration and targeted safety rules (unhandled promises, unsafe any use, unused code, justified compiler suppressions, appropriate boolean checks and React Hooks rules). Prettier owns formatting; avoid excessive lint configuration. Quality checks must be executable and enforced, not only documented.

Use root npm commands for installation, development, build, start, type checking, lint, formatting/checking, unit/integration tests, coverage, browser tests, verification and benchmarking. Proposed names: `npm ci`, `npm run dev`, `npm run build`, `npm start`, `npm run typecheck`, `npm run lint`, `npm run format`, `npm run format:check`, `npm test`, `npm run test:coverage`, `npm run test:e2e`, `npm run verify`, `npm run benchmark`. Script responsibilities and initialization behavior are selected in D15/D18/D19; actual scripts require implementation. Use a shared verification entry point locally and in GitHub Actions; keep specialized sustained performance evidence separately runnable and required before claiming R2 completion. CI should execute quality checks, unit/property/API/database tests, controlled concurrency and failure checks, production build and browser smoke workflows. Failed checks prevent release-ready status. CI gates are selected in D18 (O28). Tight latency targets should be measured in a documented controlled environment, not assumed from noisy shared CI runners. Optionally add manually triggered benchmark CI if justified.

Verify native installation and basic execution on macOS ARM64 and Linux x64; document actual supported/tested environments. Pin runtime/dependencies and trusted CI action versions or commit SHAs; never commit credentials or runtime database files; deterministic seed data, reproducible builds, review dependency vulnerability findings rather than suppressing or blindly auto-fixing. No mandatory hooks, elaborate release automation or Docker in core.

Maintain concise repository-level agent steering instructions (`AGENTS.md`, D19/O29) covering canonical requirements, agreed design authority, code boundaries, verification commands, quality standards and unapproved scope. Guidance does not replace compiler/lint/test/CI enforcement or human review. Preserve genuine, meaningful incremental commits showing direction of AI-assisted work. Approximate actual time spent must be reported; formal time-tracking tooling is not mandatory. Agent workflow, release procedure and definition of done are selected in D19 (O29).

### Testing decisions and feasibility

D18 selects a custom Node/TypeScript performance/correctness harness over k6 plus separate checks. It exercises real HTTP(S), measures achieved throughput and latency, and verifies every decision and complete explanation during both plan and override edits per D7. History-based policy revision is committed (D6); history-based replay with independent reference model and ordering checks is selected in D18 (O26). No Redis, queues, worker pools, advanced monorepo tooling or extra distributed infrastructure initially. Performance expectations remain provisional; no runtime, installation, test, security or performance results have been established in this checkpoint.

06 / DATA MODEL & INTERFACES

# Phase 5 — Selected design

D13–D14 refine Claude's proposals under the user's delegation to make routine engineering decisions autonomously. They are selected, not independently accepted by Claude. D1–D12 and the canonical requirements remain authoritative. O06/O09–O11 are selected; O07/O08/O24 remain resolved. No separate Phase 5 review gate.

## D13 — Data model | Selected

Six domain tables in SQLite STRICT mode; sparse current policy and unified append-only history. No separate assignment, enum-option, effective-entitlement or policy-counter table. Migration bookkeeping is infrastructure, not domain policy. Use required TEXT identifiers for reference entities (lowercase ASCII slug `[a-z0-9][a-z0-9._-]{0,127}`); case-sensitive exact identifier matching. The character class includes underscore and hyphen; `acct_000123` is valid. Names are nonblank text (max 200 Unicode code points); account names need not be unique. Description is optional text (max 1000); enum options are a nonempty JSON array of distinct nonblank strings (each max 128 code points), with exact case-sensitive membership. Static reference data is validated when initialized; catalog definitions are not editable at runtime.

| Table | Columns | Keys and constraints |
|---|---|---|
| `plans` | id TEXT, name TEXT, description TEXT nullable | PK id, name unique, id and name required; description is read-only text of at most 1000 code points, not policy. |
| `capabilities` | key TEXT, type TEXT, enum_options TEXT nullable, description TEXT nullable | PK key; type required and one of boolean/integer/enum; enum_options required JSON array for enum and SQL NULL otherwise. Domain validates option contents. |
| `accounts` | id TEXT, name TEXT, plan_id TEXT | PK id; all required; FK plan_id → plans.id; stable assignment. |
| `plan_grants` | plan_id TEXT, capability_key TEXT, value TEXT, revision INTEGER | Required composite PK (plan_id, capability_key); FKs to plans/capabilities; supported non-null scalar JSON value; revision 0..MAX_SAFE_INTEGER. |
| `account_overrides` | account_id TEXT, capability_key TEXT, effect TEXT, value TEXT nullable, revision INTEGER | Required composite PK (account_id, capability_key); FKs to accounts/capabilities; effect required grant/revoke; grant requires supported non-null scalar JSON, revoke requires SQL NULL; revision 0..MAX_SAFE_INTEGER. |
| `policy_history` | id INTEGER, at TEXT, actor TEXT nullable, subject_kind TEXT, subject_id TEXT, capability_key TEXT, operation TEXT, before TEXT nullable, after TEXT nullable, reason TEXT nullable | id INTEGER PRIMARY KEY AUTOINCREMENT, 1..MAX_SAFE_INTEGER; required at/subject_kind/subject_id/capability_key/operation; FK capability_key → capabilities.key; subject_kind plan/account; operation create/update/delete; before/after are JSON objects or SQL NULL with presence rules below. |

Foreign keys enabled on every connection; restrictive/no-cascade reference deletion. Composite PK columns explicitly NOT NULL. The polymorphic history subject is validated against the relevant static entity in the write transaction rather than introducing a generic subject table or duplicating foreign keys. History remains inspectable after a policy row is deleted. Current revisions are not FKs because seed revision 0 has no history row; application writes enforce the relationship and tests verify it.

**Value representation and validation.** Store canonical JSON scalar text via JSON.stringify after strict structural and capability-specific domain validation: true, integer 0..9007199254740991, or a catalog enum string. No false, JSON null, array, object, or floating-point/non-safe integer benefit. A revoke uses SQL NULL only; no row denotes absence. Database checks require valid JSON and allowed scalar types, with explicit null checks/CASE guards to prevent NULL-valued CHECK expressions from accepting invalid states; enforce numeric range using JSON numeric extraction. Domain code enforces capability type and enum membership; strict mutation JSON bodies require numeric benefit and expectedRevision number tokens to use canonical unsigned decimal integer syntax (`0` or `[1-9][0-9]*`), and validate safe-integer range. This wire convention rejects fractional or exponent syntax, even if binary floating-point parsing would round it to an integer; normal JSON.stringify of supported numbers emits canonical integers. Use source-aware parsing on bounded mutation bodies (e.g. JSON.parse reviver context.source, confirmed at M0) without losing existing prototype-poisoning protections; if unavailable, use a vetted equivalent or fail startup, not a regex over arbitrary JSON. Test raw `9007199254740991.4`, `1e-400`, numeric strings, valid zero and max, and malicious object keys; keep response/read hot path unchanged. Test exact safe-integer round trips. Parse and validate stored values/types before resolution; unexpected invalid persisted data yields an error, never a fabricated denial or grant. Detailed error handling D16/O18. STRICT typing is defense in depth, not a substitute for validation.

**History and metadata (O09).** One committed change creates one entry. `before`/`after` contain policy snapshots only: plan `{value}`, override `{effect:"grant",value}` or `{effect:"revoke"}`; absence is SQL NULL, serialized as JSON null. Create: before absent/after present; update: both present; delete: before present/after absent. Enforce presence and JSON object shape at database level, validate actual shape and type in domain code. History IDs are allocated automatically, not supplied by clients. History is not event sourcing. UTC timestamp generated by server, ordering by ID not time. Actor comes from fixed simulated list or SQL NULL, not authenticated (D3); reason optional plain text, trim explicitly, require 1–500 Unicode code points after trimming, reject NUL, reject null/blank when supplied; omitted = SQL NULL. Render as text, never markup. No reason on current policy; reason-only no-op writes nothing. Never include reasons or actors in evaluation or routine request/error logs; D17/O21 specifies redaction. History is application append-only: reject UPDATE/DELETE with triggers, enable recursive_triggers on every app connection, use ordinary INSERT (no REPLACE/upsert), test UPDATE/DELETE/REPLACE and rollback behavior. Not tamper-proof; privileged DB access is outside claim.

**Revisions and writes.** Committed history IDs increase and are never reused; gaps allowed; rolled-back allocations are not observable. Seeded entries = 0. Bound history ID and revision tokens to JS safe integers, refuse mutation atomically on exhaustion (service/internal error, operational handling D16/O18); no wraparound. `BEGIN IMMEDIATE`; read current entry, validate expected token (null only for create) and mutable domain rules; determine semantic no-op after comparison; for real change insert history and obtain ID, then apply INSERT/conditional UPDATE/DELETE by key and expected revision. Insert guarded by composite PK. Any failure or zero affected rows on an expected existing-entry mutation rolls back history and policy; return conflict with authoritative current entry/null when confirmed. No-op validates token and returns current entry with current global revision, writes nothing. Mutation result captures entry and revision inside transaction, returns only after commit. Unknown acknowledgement is not a confirmed rollback (O16). No tombstones; conditional create tests current absence only (O08). No automatic retries.

**Evaluation read.** Prefer one indexed SELECT including static capability metadata, rather than startup caching; no mutable cache. Unknown capability takes precedence if both identifiers are unknown on evaluation; management checks subject first (D14). Example query:

```sql
SELECT c.key, c.type, c.enum_options,
       a.id AS account_id, a.plan_id,
       g.value AS grant_value,
       o.effect AS override_effect, o.value AS override_value,
       (SELECT COALESCE(MAX(id), 0) FROM policy_history) AS policy_revision
FROM capabilities c
LEFT JOIN accounts a ON a.id = :account
LEFT JOIN plan_grants g
  ON g.plan_id = a.plan_id AND g.capability_key = c.key
LEFT JOIN account_overrides o
  ON o.account_id = a.id AND o.capability_key = c.key
WHERE c.key = :capability;
```

No row = unknown capability; null account_id = unknown account. Missing grant value is distinct from a stored JSON value; override effect identifies absence/revocation. One statement supplies all inputs and revision from the same committed snapshot. Pure resolver returns decision/explanation; service attaches snapshot revision. No separate policy-state table. Use prepared statements and typed row mapping. Indexes: primary keys for hot path, `(name COLLATE NOCASE, id)` for account search, `(subject_kind, subject_id, id)` for history; no speculative extra indexes. Verify query plan, MAX(id) lookup and measured latency at realistic history depth during early feasibility experiment; optimize only when measured.

### Invariants

- **I1:** At most one grant per (plan, capability) and one override per (account, capability). A revoke has no value; every grant has a valid non-null benefit.
- **I2:** A stored value matches the capability's declared type and enum options; enforce through authoritative domain validation and persistence safeguards.
- **I3:** History is append-only; committed IDs strictly increase and are never reused (gaps allowed).
- **I4:** For a current entry with revision r > 0, the latest history row for its subject/capability key has id = r and its after snapshot equals the current policy (excluding revision/metadata). For a current entry with revision 0, no history row exists for that key. For an absent entry, no history exists for that key or the latest row is a delete. Check all three cases in database integration tests and the O26 final-state check, using the union of active and historical keys.
- **I5:** Current policy revision is the highest committed history ID (0 if none), read in the same snapshot as evaluation inputs.
- **I6:** The pure resolver is deterministic and total over valid combinations of plan grant present/absent and override grant/revoke/absent.

**Seed/initialization boundary.** Deterministic versioned generator and documented seed identity, normal demo and benchmark dataset configurations; account IDs use `acct_` followed by a six-digit zero-padded positive sequence (e.g., `acct_000123`); seed once into a new database with initial policy revision 0/no history. Never silently reseed, reset, or mutate reference data on ordinary startup. Benchmark uses a separate disposable database. Initialization/migration coordination is selected in D15/O14.

## D14 — Interfaces | Selected

REST JSON under `/v1`; TypeBox shared schemas and strict request validation (O03). `Cache-Control: no-store` on API responses (including errors and management/history); generated `/openapi.json` conditional on straightforward accurate generation. No bulk evaluation/mutation, external IAM, or separate service. Exact response schemas below are the contract direction; implementation verifies actual serialized responses.

**Evaluation.** `GET /v1/accounts/{accountId}/entitlements/{capabilityKey}` returns 200 for both grant and denial. Example:

```json
{
  "accountId": "acct_000123",
  "capability": "portfolios.max",
  "type": "integer",
  "allowed": true,
  "value": 100,
  "explanation": {
    "source": "override",
    "plan": {"id": "pro", "grant": {"value": 50}},
    "override": {"effect": "grant", "value": 100}
  },
  "policyRevision": 4812
}
```

`source` = plan/override/default; `plan.grant` and `override` null when absent, override discriminated union grant with value or revoke without value; denied value null, allowed value non-null even if zero. Successful responses always include safe-integer policyRevision, including denial. Errors need not include revision. No reasons/actors. Unknown capability/account 404, never a policy denial. UI sentence rendered from same structured explanation.

**Administration.** Identifiers in paths use D13 grammar. List/read response shapes (all JSON):

| Method and path | Response |
|---|---|
| `GET /v1/capabilities` | `{items: Capability[]}`; capability = key, type, enumOptions (array or null), description (string or null), sorted by key. |
| `GET /v1/plans` | `{items: PlanSummary[]}`; id/name/description (string or null), sorted by id. |
| `GET /v1/plans/{planId}` | `{id,name,description,grants: GrantEntry[]}`; grants sorted by capabilityKey. |
| `GET /v1/accounts?search=&limit=&offset=` | `{items: AccountSummary[],nextOffset: number|null,total}`; each id/name/planId; `total` counts every match, so the UI can say “page x of y”. |
| `GET /v1/accounts/{accountId}` | `{id,name,planId,overrides: OverrideEntry[],current: CurrentValue[]}`; both sorted by capabilityKey and read from one committed state. `current` has every capability as `{capabilityKey,source,allowed,value}`, decided by the same resolver as an evaluation. |
| `GET /v1/history?subjectKind=&subjectId=&before=&limit=` | `{items: HistoryEntry[],nextBefore: number|null}`. |
| `GET /v1/actors` | `{items: string[]}`; fixed simulated identities, stable order. |
| `PUT /v1/plans/{planId}/grants/{capabilityKey}` | Conditional create/update. |
| `PUT /v1/accounts/{accountId}/overrides/{capabilityKey}` | Conditional create/update. |
| `POST /v1/plans/{planId}/grants/{capabilityKey}/remove` | Conditional removal. |
| `POST /v1/accounts/{accountId}/overrides/{capabilityKey}/remove` | Conditional removal (restores inheritance). |

GrantEntry = `{capabilityKey,value,revision}`. OverrideEntry = `{capabilityKey,effect:"grant",value,revision}` or `{capabilityKey,effect:"revoke",revision}`. HistoryEntry = `{id,at,actor,subjectKind,subjectId,capabilityKey,operation,before,after,reason}`, nullable actor/reason/before/after as D13, snapshots have no revision or metadata. Subject and capability metadata are never duplicated in ordinary evaluation. Management reads expose only appropriate information for the local demonstration; local access safeguards D17/O19–O20.

**Mutation requests.** Plan PUT `{value,expectedRevision,reason?}`; override grant PUT `{effect:"grant",value,expectedRevision,reason?}`; override revoke PUT `{effect:"revoke",expectedRevision,reason?}` (value forbidden, including null). expectedRevision required, null = create, nonnegative safe integer = existing-entry token, 0 valid. Remove POST `{expectedRevision,reason?}`, required non-null token. Use POST remove action rather than DELETE with a reason in URL or body: keeps optional free text in JSON, avoids ambiguous DELETE request content and header encoding, at cost of one action route per resource. Removal still deletes the current policy entry; no automatic retries. Optional `X-Acting-As` header from fixed configured list, absent = null; not authentication. Reject invalid actors/fields, unknown properties, null or blank supplied reasons. Do not log bodies/reasons/actors routinely. Reference existence and type checked authoritatively inside transaction.

**Mutation response.** Common `{changed:boolean,entry:GrantEntry|OverrideEntry|null,policyRevision:number}` (route-specific entry type). 201 on create (no Location header; parent detail GET for subsequent retrieval), 200 update/remove/no-op. Remove returns entry null; changed true. No-op returns unchanged entry and changed false, current snapshot revision, no history. Responses describe committed state of that mutation, not a promise no other edit happened later. Conflicts 409 carry current entry/null; stale drafts retained by UI. Repeated remove with old token is conflict, not success. Unknown result from transport/commit failure requires reconciliation, not blind retry (O16).

**Errors.** Uniform `{error:{code,message,details}}`, details object (empty if no detail; mutation errors add outcome as specified in D16); validation details `{issues:[{path,message}]}` with safe messages, conflict details `{currentEntry: entry|null}`. No stack traces/SQL or reasons in ordinary errors.

| Status | Code | When |
|---|---|---|
| 400 | validation_failed | Malformed JSON, schema/domain rule violation, invalid query/actor/identifier shape. |
| 404 | account_not_found / capability_not_found / plan_not_found | Well-formed unknown reference. |
| 409 | already_exists | Conditional create on existing row. |
| 409 | revision_conflict | Expected existing entry missing/stale (including repeated remove). |
| 503 | storage_unavailable | Cannot obtain authoritative policy/storage; fail closed on evaluation. |
| 500 | internal_error | Unexpected internal failure; no implication of rollback without confirmation. |

Standard HTTP protocol errors (e.g. unsupported media type, unknown route) use corresponding status with consistent safe envelope where framework permits. Their codes (approved by the owner, 13 December 2026) are `route_not_found` (404), `forbidden` (403, a rejected request and not an entitlement denial), `request_timeout` (408), `payload_too_large` (413) and `unsupported_media_type` (415). Lock contention/ambiguous outcome/invalid data classifications D16/O15–O18; no promise every malformed field is listed when validation stops early. On mutations prioritize valid structure then subject existence then capability existence then concurrency and domain validation; evaluation checks capability first by query shape. Evaluation uses `capability` while management entries use `capabilityKey`; both identify the same catalog key; no writes for rejection.

**Search and pagination (O11).** Customer search optional trimmed literal text found anywhere in the name or the account ID, ignoring ASCII case (amended 14 December 2026); SQLite NOCASE is ASCII only, documented for synthetic demo, not full Unicode search. Escape wildcard characters if using LIKE, parameterize. Empty search browses all; order by name COLLATE NOCASE then id, stable offset pagination suitable for fixed catalog (default limit 20, max 100; offset nonnegative safe integer, clamp/empty for beyond dataset; return nextOffset only if more). Search max 200 code points, reject NUL; fetch limit+1. No full-text search or ranking. History accepts optional subjectKind (plan/account) and subjectId as a pair: both absent lists all history, both present filters by existing subject, exactly one supplied is a validation error; newest-first by ID, optional exclusive `before` positive safe integer, default limit 20 max 100; nextBefore = last returned ID only when more exist; new edits do not shift older pages. Admin filters and pagination use documented canonical decimal query-string parsing, reject malformed/duplicate/unknown query parameters, no silent JSON body coercion. Read-only static lists bounded by fixed catalog. History may grow; operational limits D17/O22, no deletion in core.

**UI input for O13.** Plans view/edit individual grants; accounts search and view/edit overrides; check one customer/capability and render explanation; history accessible per plan/account. Simulated identity picker labeled unauthenticated. Pessimistic saves, conflict review, draft preservation and stale-result handling follow O04. UI/recovery selected in D15/D16 (O13/O16). Local access safeguards D17; external access conditional.

**Design references:** SQLite STRICT tables (https://www.sqlite.org/stricttables.html), conflict resolution and recursive delete triggers (https://www.sqlite.org/lang_conflict.html), HTTP DELETE content semantics (https://www.rfc-editor.org/rfc/rfc9110.html#section-9.3.5). These support selected design trade-offs, not proof of application behavior.

07 / COMPONENT RESPONSIBILITIES

# Phase 6 — Component responsibilities

## D15 — Module boundaries, admin workflows and initialization | Selected (O12–O14)

**O12 — Package and dependency boundaries.** Retain the D12 workspace. Prefer small functional modules and explicit dependency injection at the application composition boundary, not a generic repository framework, dependency-injection container, microservices or CQRS/event sourcing. Suggested source layout (filenames may change without changing responsibilities):

| Location | Responsibility and dependency rule |
|---|---|
| `packages/shared/src/` | TypeBox wire schemas, inferred types, domain primitives and error contracts. No server/browser framework, SQL, authoritative policy resolver or runtime configuration. |
| `apps/api/src/domain/` | Pure entitlement resolver and capability-specific value rules. No SQL, HTTP, clock, logging or shared mutable state. |
| `apps/api/src/persistence/` | Connection setup, prepared statements, validated row mapping, coherent evaluation query, catalog/management reads, history and explicit transaction helper. No HTTP or UI. |
| `apps/api/src/services/evaluation/` | Obtain one snapshot, distinguish unknown IDs, call resolver, attach policy revision. No persistent writes. |
| `apps/api/src/services/management/` | Validate domain intent, own single-entry transaction boundary through persistence helper, compare tokens, append history, mutate and construct committed result. No HTTP reply handling. |
| `apps/api/src/http/` | Fastify schemas, routes, request normalization, local access guards, safe error mapping, readiness/static serving. Call services; never manipulate SQL directly. |
| `apps/api/src/app.ts`, `main.ts` | Application factory accepts configuration and dependencies; entry point owns startup, signals and close. Tests can construct app against disposable real DB. |
| `apps/web/src/` | Routes/pages, typed fetch client, focused server-data hooks, typed editors, history/explanation components and local drafts. Shared schemas/types only, no server imports or duplicate authoritative resolver. |
| `tests/`, `benchmarks/` | Independent process/browser tests, independent reference model, reproducible load harness and evidence. Reference model does not import production resolver, mutation semantics or SQL mapping. |

Evaluation path: route validation → evaluation service → single persistence query (D13) → pure resolver → response schema serialization. Resolver receives explicit plan identity, capability definition and optional grant/override; produces allowed/value/explanation. Revision is attached by service from that same snapshot. Management route validates wire structure before calling service; service owns semantic checks and the entire synchronous transaction through one connection. No await/network calls inside a write transaction; do not send HTTP success until commit returns. Domain errors are typed/discriminated internally and mapped once at HTTP boundary. SQL errors are never returned verbatim. Avoid wrapping a database handle in a large generic CRUD interface; narrow operations represent real query/transaction needs. Use actual database tests in addition to pure tests. Admin detail reads use one query or short read transaction for coherent parent/entries; no multi-request atomic UI view claim. History is a separate point-in-time list.

**O13 — UI workflows.** Three navigation destinations: Plans, Accounts, Check entitlement. Suggested routes `/plans`, `/plans/:planId`, `/accounts`, `/accounts/:accountId`, `/check`; direct links and back/forward supported. Default route redirects to plans. History is a panel on plan/account detail; no separate analytics dashboard. A persistent picker, labelled “Admin:” with a note that there is no sign-in, offers the configured identities and starts on the first; editors hold saving until the list has loaded, while the API still accepts a request with no actor header. Picker state is local, not identity/security storage.

| Workflow | Behavior |
|---|---|
| Plans | Select plan, list all capability definitions with current grant/absence, type-aware editor, add/update/remove per capability (a yes/no grant has one value, so only add/remove); no plan creation/reassignment. |
| Accounts | Debounced literal search within name or ID (about 250 ms), paginated results; choose account, show assigned plan and its overrides; edit/add grant or revoke, or remove override to restore inheritance. Distinguish explicit revoke from inherited denial. |
| Check | Select account/capability, explicit Check action, show allowed/denied, typed resolved value (zero not empty), plan grant, override or absence, source and policy revision. No browser-side authoritative evaluation. Label result as point-in-time; clear or mark stale after a known relevant edit (conservatively after any known policy change); recheck manually. |
| History | Show newest changes, actor labeled simulated, UTC timestamps (display local or UTC with label), before/after, reason; load older pages by cursor, refresh from newest after confirmed edit. Render arbitrary text safely. |

Editors: boolean grant fixed true; integer input holds a string draft until canonical nonnegative decimal parsing and safe-integer checks; enum select from catalog; revoke has no value. Explicit removal with confirmation, not interchangeable with revocation. One optional reason per edit; retain unsaved drafts on failure. Save per row, disable duplicate submit for that row while pending; no global locking of unrelated rows. Show loading, empty, validation, service failure, conflict and confirmed success with textual messages. Use labels, focus management, keyboard operation and accessible status announcements. Server remains authoritative.

Client fetch wrapper uses typed responses, checks status, parses/validates enough to distinguish malformed or missing responses from success; no automatic mutation retries. Cancel obsolete GET requests using AbortController and guard result updates by selection/request sequence even if abort is ineffective. Keep draft token captured at edit start; refresh must not silently rebase unsaved edits. On 409 display latest server entry beside draft, allow explicit review/reload or intentional resubmit using latest token; if entry vanished, explicit create is a new intent. On uncertain result retain draft, show unknown outcome, refresh entry and history per D16; no blind retry. If save confirmed but refresh fails, show saved/refresh failed and do not resubmit. Separate history/entry reads may differ in revision, so label point-in-time and allow refresh; never claim atomicity across separate requests.

**O14 — Initialization.** Use explicit `npm run db:init` before first start; `npm start` does not create or reseed a database. Default demo path under ignored `var/`; separate disposable paths for tests/benchmark. Validate resolved path and refuse if the target or its SQLite sidecars already exist (including empty files and symlinks). Build a new database in a unique private temporary location in the same target directory/filesystem, using numbered SQL migrations and minimal infrastructure metadata (migration ledger and seed profile/version/fingerprint). Set WAL outside transactions; run schema and seed atomically where supported. Validate metadata, execute `PRAGMA wal_checkpoint(TRUNCATE)` successfully, close all handles and confirm no required WAL sidecar remains. Publish the completed main file atomically without replacement using a same-filesystem hard link (`fs.link`), then remove the temporary name; ordinary rename can overwrite a concurrently created target on POSIX, so do not use check-then-rename. A competing initializer must fail clearly on EEXIST and clean only its own temporary files; do not remove the winner’s database or sidecars. Fail safely if no-clobber publication is unsupported; document local filesystem requirement. Test concurrent init, failed seed/checkpoint, existing target refusal and no partially published DB. No in-place initialization lock or 5 s CLI wait needed. Retain versioned seed metadata, independently verifiable fixture manifest/hash and read-only startup schema/metadata checks before listening. A second serving process opens the same completed existing DB independently. Future explicit offline migrations require all serving processes stopped and backup; no online migrations or reseed. Use a new path for fresh fixtures, document manual backup/restore. Verify foreign-key settings at startup; no full integrity scan on hot path.

08 / ERROR HANDLING

# Phase 7 — Error handling and edge cases

## D16 — Failure semantics and recovery | Selected (O15–O18)

**O15 — Storage and time budgets.** Initial runtime settings per connection: WAL, foreign_keys ON, recursive_triggers ON, synchronous FULL, busy_timeout 25 ms, wal_autocheckpoint 1000 pages. Set/check these explicitly; startup verifies WAL and engine support. FULL prioritizes durability of acknowledged edits subject to the operating system/filesystem sync semantics, not disaster-proof storage. Keep `fullfsync=OFF` initially; on macOS ordinary fsync need not flush the drive cache, so power-loss durability without fullfsync is weaker. Record fullfsync and checkpoint_fullfsync settings in feasibility and benchmark reports; no power-loss guarantee. See https://www.sqlite.org/pragma.html. Keep read snapshots short, no I/O in transactions. These settings are initial tunables subject to early feasibility measurements; retain FULL unless a documented, approved change to durability guarantee is made. Do not hide lock waits or checkpoint cost in performance measurements. Keep normal auto-checkpoint settings in acceptance; measure checkpoint cost separately as described in O25. SQLite WAL and FULL behavior reference: https://sqlite.org/wal.html and https://www.sqlite.org/pragma.html. No background checkpoint scheduler initially. Bound request body to 16 KiB and request/header receive timeout to 10 s; keep-alive idle 5 s as initial config. Exact Fastify/Node configuration confirmed against installed versions. UI GET and mutation client timeout 5 s; benchmark deadline 2 s per scheduled request (D18). These are failure handling budgets, not service latency targets. A JS timer or HTTP timeout cannot interrupt synchronous SQLite work; disconnect/timeouts do not imply cancellation or rollback. No promise of hard server-side transaction deadline. Use measured event-loop delay and short queries/transactions; never increase lock waits simply to hide contention. Storage busy/locked maps to 503 storage_unavailable, not logical 409; caller may retry a read manually. No automatic mutation retry or retry-after promise.

**O16 — Mutation outcomes.** Successful response means committed change or validated no-op. For rejection before mutation, or failure with rollback verified on usable connection, response explicitly indicates `details.outcome: "not_committed"` on mutation errors (alongside issue/conflict fields); no policy/history changes. For storage/internal mutation errors when commit/rollback cannot be established, use `details.outcome: "unknown"`; do not assert rollback. A commit failure with no reliable transaction state, disconnect after submission, timeout, malformed response or missing acknowledgement is unknown from the client perspective. If transaction remains active and rollback succeeds, classify confirmed rollback; if transaction state or connection is uncertain, stop using that connection and mark process not ready, fail closed until restart. Never attempt to undo an acknowledged or possibly committed edit based on a client timeout. Known HTTP 400/404/409 from our validated application envelope are rejected; unexpected proxy/framework/network errors are uncertain unless known pre-handler rejection is explicitly established. A failed HTTP response is not proof of policy failure. On unknown outcome, UI fetches latest entry and subject history; compare current value/revision, intended change, actor/reason if available. This may establish current state but not uniquely identify a particular operation under concurrent identical edits; present uncertainty honestly, require explicit new edit with fresh token if needed. No idempotency key or automatic retry in core; possible future operation correlation if warranted. Confirmed save + failed refresh is shown as confirmed save with refresh error. History includes committed changes even if acknowledgement lost.

**O17 — Concurrency and validation.** Keep D5/O08 semantics; do not reopen absence cycle.

| Case | Result |
|---|---|
| Invalid wire shape, unknown actor, bad value, invalid enum/type or reason | 400; no mutation/history. |
| Unknown plan/account/capability with well-formed ID | 404; no mutation/history. Evaluation checks capability before account; management checks subject before capability. |
| Conditional create when present | 409 already_exists; current entry. |
| Conditional create after intervening create/delete | Allowed if currently absent; new committed ID. |
| Existing-entry update/remove with missing or changed token | 409 revision_conflict; current entry/null, including repeated remove and delete/recreate. |
| Stale no-op | 409; token checked first. |
| Valid equal-value/effect save with valid token (including reason only) | 200 changed:false, same entry token; no history. |
| Valid grant/revoke changes or redundant override created/removed | Real policy change; one history entry and new revision. |
| Unique/constraint failure despite validated state | Roll back; translate known conflict only if actual condition verified, otherwise safe internal error. |
| Failure after history insert or after policy write before commit | Roll back both; failure injection tests. |

Precedence: structural request validation before database access; subject/capability existence, then current token/existence, then semantic value validation (and no-op comparison) in transaction. Invalid edits never modify state. Persisted value validation before use, including capability type/enum, safe integer, effect/null rules and references expected by query; malformed data is not converted to a denial.

**O18 — Startup, runtime failures, shutdown.** Missing schema/unsupported schema/seed profile, invalid config, unavailable DB, unsafe engine version or incompatible dependencies: log safe diagnostic, exit nonzero before listening. Runtime busy/unavailable I/O → 503; unexpected corrupt or invalid persisted policy → 500 internal_error (or 503 when authoritative storage unavailable), fail closed, log safe category/request ID; if connection no longer trustworthy mark not ready and stop serving policy, restart manually. Do not serve cached policy or fallback allow in core. No history ID exhaustion wrap: atomic refusal (500), operator action required. Use route-specific error mapping and no-store even on errors; no raw SQL, stack, body or reason in responses. On SIGINT/SIGTERM mark not ready, stop accepting new requests, drain in-flight work, then close connection; initial graceful deadline 10 s, exit nonzero on forced termination. Synchronous work cannot be preempted by JS timeout; supervisor may terminate process. SQLite recovery protects transactions under stated assumptions; do not assert power-loss testing. Test controlled rollback, unavailable storage and lost acknowledgement independently; process kill/recovery evidence if claiming it. Runtime logs distinguish known rejection and unknown write outcome without exposing sensitive inputs.

09 / SECURITY & OPERATIONS

# Phase 8 — Security, scalability and maintainability

## D17 — Local trust boundary, operations and scalability | Selected (O19–O22)

**O19–O20 — Trust and transport.** Core is a local synthetic-data demo, not a production multi-tenant authorization system. Bind API and Vite explicitly to `127.0.0.1`, default API 3000 and dev UI 5173 (configurable validated ports); no `0.0.0.0` or public bind option in core. One origin in built reviewer app; dev proxy only on loopback. No login or role management, no secrets required, simulated identities are labels only. Every local client with host access can act as any simulated admin and evaluate any synthetic account; account isolation refers to policy effect, not caller-level access. README states this limitation. No public exposure or real data until appropriate authn/authz and tenant scoping, trusted actor attribution, transport, CSRF/rate limits and deployment security are designed and tested; B1 conditional. HTTPS required on externally accessible production endpoints; TLS termination at a trusted ingress and encrypted untrusted internal hops are the intended boundary if deployed, exact provider deferred. Do not expose the local app by merely changing bind host or port forwarding; the SSH tunnel of the amendment below is the one exception.

**Amendment (B1, owner approved 14 December 2026).** The application may run on one cloud server for the optional bonus, if it still listens only on the server itself; the only open entry is SSH, with a key, from one chosen address; it is reached through an SSH tunnel; and it holds only synthetic data. Anyone with the key can act as any admin. Sign-in and the other protections are still required before any public access.

Local browser safeguards: exact configured Host/authority allowlist (`127.0.0.1:<port>` and `localhost:<port>` for the relevant listener; reject unknown/missing/ambiguous values, no trustProxy or forwarded host), applies to API/static and Vite dev host configuration. Dev proxy uses known upstream Host; browser Origin remains original configured loopback UI origin. Allow only exact `http://127.0.0.1:<port>` and `http://localhost:<port>` origins for the relevant built listener or configured dev UI, matching the request Host in built mode or the explicitly configured dev-proxy origin in development. Do not allow arbitrary loopback ports or confuse same-site with same-origin. Print the canonical 127.0.0.1 URL in startup logs and README; localhost is a permitted alias but IPv6-first resolution may fail on an IPv4-only listener. No permissive CORS or credentials; reject foreign Origin when supplied and cross-site Sec-Fetch-Site requests to API; require JSON Content-Type on PUT/POST and a valid same-origin Origin when browser supplies one. Explicitly allow missing Origin for trusted local CLI/test clients, not as auth; reject opaque `null` Origin. No GET mutations. Test cross-origin simple form, preflight/foreign-origin JSON, unknown Host/DNS-rebinding-style request, same-origin UI and direct CLI. Same-site different port is not same-origin; check exact Origin when present. These are defenses against ordinary malicious browser-origin requests, not protection from malicious local software or arbitrary same-origin script. Do not rely on simulated header, CORS, or loopback alone as authentication. Serve built assets same origin, no external script/CDN needed; set nosniff, frame-ancestors 'none' and a basic restrictive CSP for built UI (self scripts/styles/connect; allow only what actual build needs; dev HMR separate), test real UI with headers. Render reason/name via text not HTML; parameterized SQL, strict inputs and bounded payloads. No secrets, real credentials or runtime DB in repository; local DB path ignored, use normal OS file permissions. Apply dependency review and patched SQLite/Node checks before release. Avoid overstated security claims.

**O21 — Observability.** Structured logs with server-generated request ID, route template (not raw URL/query), method, status, duration, safe error category and mutation outcome. No request/response bodies, reason, actor, authorization header or raw policy values by default; disable Fastify automatic raw request logging or configure safe serializers/redaction, test representative logs. Log management/error events; suppress successful per-evaluation logs by default to avoid load distortion, report logging settings in benchmark. Do not persist per-evaluation decisions. `GET /health/live` indicates process responding, `GET /health/ready` verifies initialization/readiness flag and a cheap authoritative read, 503 on unavailable; not full policy audit. Same local Host/origin protections. Lightweight benchmark instrumentation: event-loop delay, process CPU/RSS, request counts/status and edit latency; no metrics backend, tracing system or monitoring service. Measure settings consistently with reviewer run; avoid high-cardinality labels. Diagnose errors using request ID and safe local diagnostics, no external telemetry.

**O22 — Operational boundaries.** One local application with durable SQLite on same host/local filesystem; not NFS/network share or multi-host WAL. One connection per process initially; S3 independent connections. Bound account/history pages to D14 limits, JSON body 16 KiB, search length and ID sizes; fixed small catalog and per-subject policy set. Allow a bounded paginated global history view when both subject filters are absent; no unbounded history endpoint. Default auto-checkpoint 1000 pages, short reads; observe WAL size, busy/lock waits and tail latency at benchmark/feasibility. If needed tune checkpoint settings based on evidence; no automatic destructive retention, vacuum or live migrations. History grows indefinitely in core; document disk capacity and future retention/migration considerations (retention would affect replay and revision invariants). Use SQLite-aware backup via supported backup mechanism, or stop all processes cleanly and back up the complete database state including any required WAL files; never blindly copy only the live main DB. For demo, document offline restore into a separate location and validate metadata/integrity before start; no scheduled backup/restore SLA or disaster recovery claim. Benchmark DB disposable, no reset of user-selected existing DB. Document tested environment and known native dependency limitations. Scale path: indexes/query and transaction tuning first; if evidence requires multi-host or materially higher concurrency, reassess PostgreSQL and consistency/verification rather than prebuild portability/caching. S2 stays conditional. No production scalability, availability or security certification claim.

10 / VERIFICATION

# Phase 9 — Testing strategy and runnable evidence

## D18 — Verification and performance evidence | Selected (O23–O28)

**O23 — Harness choice.** Select a custom Node/TypeScript real-HTTP load and correctness harness in `benchmarks/`, separate process from the API, using a bounded persistent Node HTTP/1.1 client pool. The owner accepted the Node HTTP agent for M5. Close idle client connections after 4 s, below the server’s 5 s timeout, and verify connection reuse during capture. Use monotonic clock and exact latency samples for ~120k responses (percentiles by documented nearest-rank); no external load infrastructure or histogram library required initially. k6 considered; custom harness avoids cross-language trace/model integration and supports single-clock operation recording, but scheduler accuracy and client resource limits must be measured. Full verification is offline after timed run; capture compact full structured results, invocation/completion timestamps, intended writes and acknowledgements in bounded memory or buffered trace, not synchronous per-request logging. Include capture overhead in measured setup; do not remove checker inputs to hit targets. Separate report artifact includes seed/config, commit, platform, CPU/RAM, OS/runtime/driver/SQLite versions, query/durability/logging settings, process count, HTTP/TLS, commands, scheduler lag, offered and achieved rates, percentiles, errors, edit counts/latency, correctness pass/fail and resource usage. Save JSON plus short human-readable summary. Separate correctness, performance and evidence-validity results (including coverage/overlap and complete accounting); exit 0 on requested mode success, 1 correctness failure, 2 performance miss, 3 invalid/incomplete evidence; report all applicable failures, prioritize invalid evidence over correctness over performance for exit status. Unexpected transport/application failures invalidate evidence and fail acceptance. Add `--correctness-only` at lower configurable offered rate on the same fixture with the same edit/overlap, semantic and ordering checks; no performance gate or R2 acceptance claim for that mode. Raw traces are synthetic local artifacts, ignored by git unless a small representative report is intentionally committed.

**O25 — Workload protocol.** D7 provisional targets remain unchanged. Early feasibility: after minimum schema/resolver/evaluation and mutation route, run short 10–15 s real HTTP tests on the acceptance dataset, with and without edits, and a small two-process contention run. Inspect EXPLAIN QUERY PLAN (including MAX(id) at e.g. 10k+ history rows using separate synthetic fixture), event-loop delay, actual package installation on target environments and FULL commit latency (measure COMMIT duration, a proxy for sync cost, not isolated disk latency), reporting the distribution to justify the 25 ms busy timeout. Verify a small version-based checker trace before completing UI. Any target revision must be justified by measurements and recorded before final acceptance; correctness zero-error gate is not negotiable.

Sustained acceptance workload: 100k customers/5 plans/50 capabilities/125 plan grants/20k overrides, fixed deterministic seed. Generate known boolean/integer/enum grant, revoke and absent cases, deliberate hot fixtures: two or more accounts sharing an edited plan, an account with an override and unaffected control account/capability. Exact seed manifest retained; no production traffic claims. Fresh disposable initialized DB each run (seed WAL truncated during initialization), warm up reads for 10 s then drain, no warmup writes. Record warmup separately. Record WAL file size before and after the measured window, checkpoint settings, and checkpoint counts where observable without perturbing the timed run (explicit checkpoint counts always; do not invent automatic counts if the driver does not expose them). Run a separate reported checkpoint-cost experiment using a disposable representative WAL with enough accumulated edits, measure actual synchronous checkpoint duration and event-loop/tail-latency effect under real HTTP reads, and document settings/results separately from the acceptance run. Schedule 60 s open-loop arrivals from monotonic clock with configurable offered rate; initial 2050/s (small headroom for completion boundary; target achieved 2000/s). Schedule evenly or small deterministic timer batches, preserve per-request planned due times. Initially 128 evaluation in-flight limit (plus one independent writer), bounded queue 256; record scheduler lateness, queue delay and any refused/dropped arrivals. No closed-loop slowing down or silently skipping work. 25% hot evaluations (balanced across edited plan/override pairs and unaffected controls), 75% deterministic pseudo-random known account/capability pairs; include grants, denials and all types, record observed distribution. Independent serialized writer schedules one real policy-changing operation per second (60 total), alternates plan and override edits, rotates create/update/remove or revoke/grant through known valid states; deterministic expected tokens from previous acknowledgements/initial state. No competing writers in this benchmark so no expected conflicts or no-ops; competing edits tested separately. Every scheduled write must execute successfully, not silently skip; record actual timing/rate and overlap count, both types represented and actual reads overlapping mutation intervals. If no overlaps or hot coverage missing, fail evidence validity and adjust schedule before rerun. No additional writes or external access to disposable benchmark DB. Use one client clock for all evaluation and edit invocations/completions; server timestamp not used for ordering. Actual request invocation is dispatch to HTTP client, completion after entire response parsed; scheduled due time also recorded to expose coordinated omission.

Throughput gate: count successful measured-window evaluation responses completed during the fixed 60 s interval divided by 60, excluding warmup; report offered/started/completed and post-window drain separately. All scheduled measured arrivals must finish within 2 s of due time, including drain; count any drop, timeout, malformed response, unexpected status or unverified response as failure. Report dispatch-to-completion HTTP latency and scheduled-due-to-completion latency (includes client queue/scheduler delay); p50/p95/p99 gates apply to both distributions of all measured arrivals, no omission of late completions. Zero unexpected evaluation failures, zero incorrect decisions/explanations, zero missing checks, all intended mutations acknowledged/verified; achieved rate and D7 percentile targets must pass. Do not pool separate runs or cherry-pick; record failures and settings, repeat after documented changes. Measure normal built API in controlled local setup without TLS (loopback only) unless explicitly reporting alternative. Optional stress beyond acceptance workload separate. Report the distinction between synthetic performance and any production claim.

**O26 — Independent oracle and concurrency checker.** Implement a small standalone reference model with explicit seeded maps and independent policy-resolution logic, no imports of production resolver/mutation helpers or SQL mapping. Benchmark baseline from independently specified deterministic fixture manifest (shared data format OK, not production rule logic); verify initial state against manifest, including seed revision 0. In measured workload single serialized writer, record every intended change, target, expected token, invocation/ack interval and returned revision/entry. After the timed run, while the isolated database is quiescent, obtain all committed history using the unfiltered paginated API (exclusive ID cursor, newest first; reverse for ascending replay), verify before/after, target/effect/value/operation, actor/reason when supplied, and exact one history record per expected committed change, no extras, strictly increasing positive IDs (gaps allowed), match acknowledgements and final active state. Independently read the quiescent database read-only for the I4 final-state invariant across all current and historical keys; compare database history IDs and contents to the complete API result to detect omissions, and compare final current rows to the independently reconstructed state. No production persistence imports. Reconstruct states by independently applying intended mutations in acknowledged revision order; history is corroborating evidence, not sole ground truth. Fail on mismatch or missing history; never validate an incorrect write merely because history matches it. At only ~60 edits, retain baseline maps plus small per-revision changes, or replay by revision grouping; no need to copy 100k accounts for each revision. For every response, require reported revision exists, exact allowed/value/full structured explanation/account/capability/type matches reference result at that revision. No sample-only check or production resolver as oracle. Validate error/status/shape, no actor/reason leakage. Zero unchecked responses.

Real-time ordering for the constrained benchmark: successful writes are serialized by client and verified against history. For each read at revision r, require r at least latest write acknowledged before read invocation, and no newer than latest write invoked before read completion (initial 0; use actual IDs, not arithmetic offsets). Additionally require r at least the maximum revision of every read completed before this read's invocation; sweep sorted invocation/completion events on same monotonic clock, use deterministic event sequence for ties, overlapping operations may see different valid states. Check write ack/returned revisions in writer order, and revision states legal for their write intervals. With known total write order, these constraints plus matching state permit insertion of reads into that order respecting non-overlap (reads of same revision ordered by time); they cover read/write and read/read real-time edges for this workload. Do not claim a general checker for arbitrary concurrent writers or failed/ambiguous operations. Test checker itself with constructed passing overlapping traces and injected stale, future, regressing, impossible mixed explanation, missing history, wrong mutation and dropped-response traces. Controlled concurrency tests cover competing writes separately: simultaneous same-token writes from independent processes/clients in a controlled healthy database with no external lock holder: exactly one commit, every loser either 409 revision_conflict or 503 storage_unavailable with details.outcome = "not_committed"; never two commits; verify final policy and exactly one history record; unrelated rows both commit (allow separately tested lock failures, no logical conflict); same-key conditional creates; existing delete/recreate stale token; absent cycle; stale no-op; plan/override edit visibility; deliberate rollback after history insertion and after policy write; lost acknowledgement after commit and reconciliation; unavailable storage error not deny. Test bounds and synchronize using barriers/IPC rather than arbitrary sleeps where possible. Fault injection via test-only dependency hooks or spawned test fixture, never public runtime endpoints. For ambiguous outcome cases assert permitted state/history outcomes, not general linearizability proof. For observed finite workloads use precise evidence claims, not proof of correctness for all schedules.

**Test organization and traceability.** Vitest unit/property (deterministic seeds recorded on failure, fast-check shrink output), real SQLite integration, Fastify inject for HTTP contract, actual HTTP independent process tests for contention, Playwright real built UI. Test negative cases at each boundary, not duplicate every test in all layers. Use independent reference model for property checks, exact JSON response and explanation comparison, metamorphic invariants for account/capability isolation, zero, precedence, redundant override pinning, determinism. Check seed reproducibility, startup, constraints/recursive triggers, exact safe integers, malformed input/no silent coercion, unknown ID precedence, history pagination/search ordering, no-store, security origin/Host, safe logs, no-op/revisions, rollback and unavailable policy. Add tests against malformed persisted data (controlled fixture bypass of normal writes), not invalid policy in production. Test actual committed history ID bound and rollback; no power-loss claim. Add UI tests for typed form validation, conflict/review, unknown outcome, stale result and out-of-order reads where useful. Keep fixtures isolated and close handles in teardown.

| Canonical AC (number denotes position in REQUIREMENTS.md, not a new ID) | Required evidence |
|---|---|
| R1 AC1 | Seed catalog and management API tests + browser plan edit (feature and numeric grant). |
| R1 AC2 | Resolver/API inherited allowed and explanation plan. |
| R1 AC3 | Override grants absent capability, API and browser demo. |
| R1 AC4 | Override revokes plan grant, denied and override source. |
| R1 AC5 | Independent/property and integration isolation across accounts/capabilities. |
| R2 AC1 | Reproducible real HTTP sustained 100k-account acceptance report, setup/throughput/latency and target check; separate checkpoint-cost measurement. |
| R2 AC2 | Both plan/override edits, all responses independently checked for complete explanation and D6 ordering, controlled tests supplement. |
| R3 AC1 | Core acceptance checklist R1/R2/R4–R7 with actual passing evidence. |
| R3 AC2 | Artifact review of ~2-page DECISIONS.md with choices, alternatives, trade-offs, future and exclusions. |
| R3 AC3–4 | Clean checkout README run exercise and exact first line check. |
| R3 AC5–8 | Reviewer repo access/history, approximate actual time report, genuine agent-directed commits, repository link sent; optional transcripts only if willing. |
| R4 AC1 | Numeric plan grant and exact returned number, zero/max safe integer tests. |
| R4 AC2 | Enum plan grant and exact returned tier; invalid tier rejected. |
| R4 AC3 | Boolean/numeric/enum overrides, values/source checked. |
| R5 AC1 | Contract tests with/without override, plan/source and allowed; denial/explanation cases. |
| R6 AC1 | Real plan/override mutations; expected active state, one history record each, UI visible before/after. |
| R6 AC2 | Invalid input/type/reference tests leave policy and history unchanged. |
| R6 AC3 | Failure injection and transaction rollback tests, no partial state/history. |
| R7 AC1–3 | Playwright plan view/edit, account search/override grant/revoke/remove, check customer/capability and explanation; history visibility. |
| Q1 AC1 | README test commands, test/evidence index with rationale and coverage reports. |
| Q1 AC2 | Runnable benchmark, property, concurrency/failure and browser evidence for claims; optional claims only if verified. |
| Q2 AC1 | Shared lint/format/type/test/build/browser verification in CI, visible passing run. |
| Q2 AC2 | Clean checkout run/verify/release walkthrough and documented environment. |
| Q2 AC3 | Definition of done in D19 and final submission checklist. |
| S1 AC1–3 | Deferred; no claim. If pursued, temporal boundary/scheduling/historical tests. |
| S2 AC1 | Conditional; scenario-specific sustained outage latency/availability evidence and safety tests before claim. |
| S3 AC1 | Optional two-process harness below, only claim on pass. |
| B1 AC1 | Conditional; reproducible IaC deployment from nothing, only claim if performed. |

**O27 — S3 evidence.** After core verified, start two independent built API processes on different ports with same initialized local SQLite file (no shared JS memory), each verifies metadata and opens own connection. Deterministic pairs for all three types, grant/revoke/default/zero cases; compare full decision/explanation and revision on unchanged state. Require nonzero and explicit pair count (initial 100 pairs across fixture cases), report equality. Commit plan then override via one process, immediately query both after acknowledgement; both must reflect change or newer legal state (no other writes in controlled test). Swap writer instance; exercise concurrent requests during edits using D18 independent model/order checks or controlled barriers; compare only same-revision pairs, report meaningful counts and separately verify post-commit visibility, not vacuous equality. Competing saves same token across processes yield exactly one commit and one 409 in the explicitly ordered no-lock-contention case (second request dispatched after first commit/acknowledgement using stale token); genuinely simultaneous writes use O26’s 409-or-confirmed-503 rule; separate busy-timeout test validates 503 without partial update. Prove independent PIDs and separate connections; same-host storage only, no multi-host claim. Tests for core concurrency may use these processes even if S3 optional claim deferred; S3 specifically requires equal resolution demonstration. No cloud/Docker needed.

**O28 — Verification and CI.** Root `npm run verify` checks exact README first line (`reqs not read`), performs formatting check, typecheck, lint, unit/property/API/DB integration, controlled process/failure/security tests, build and Chromium browser smoke (Playwright browser install documented, CI installs dependencies). Same command in GitHub Actions on pull requests and main; Linux x64 required, verify native execution locally macOS ARM64 if available and explicitly report actual environments. Use pinned Node/npm/lockfile, npm ci, pin CI actions; deterministic seeds and disposable DB per suite, no credentials. Browser tests built app start on loopback ephemeral/configured ports and initialize fixture, wait readiness, close processes. No full sustained performance gate on noisy shared CI; `npm run benchmark` separately required for R2 release with saved report from controlled documented environment, short checker tests in CI. Document benchmark exit codes, independent result fields and lower-rate correctness-only mode; performance targets apply to the documented reference machine, not every reviewer laptop. Coverage via `npm run test:coverage`; no arbitrary overall percentage, review critical branches and acceptance coverage. CI fails on failed checks, no bypass; use branch protection if repository supports it, otherwise report actual enforcement through workflow and release procedure. `npm run test:e2e`, `npm run test:concurrency` separate focused entry points; optional `npm run test:s3` after implemented. Test strategy/evidence index maintained with actual command/artifact paths and results; no fake passed status. Avoid flaky sleep-based tests and blind retries; fix causes, record seed/traces. Dependency install/native compatibility/security review remains prerequisite, not verified by design.

11 / IMPLEMENTATION & HANDOFF

# Phase 10 — Implementation plan and optional work

## D19 — Delivery sequence, scope gates and handoff | Selected (O29); optional decisions remain conditional

**O29 — Build in independently verifiable increments.** No fixed implementation time budget was supplied; use milestones and actual remaining time, prioritize core and stop optional expansion. Do not invent a time estimate or count design as implementation. Human reviews significant decisions and agent changes; no approval required for routine implementation within agreed design. Keep canonical REQUIREMENTS.md and this TECHNICAL_DESIGN.md as authority; update design with material amendments, preserve decision IDs, record rationale. Use short `AGENTS.md` pointing to these files, workspace boundaries, scripts, strict quality/security, test obligations, no unapproved scope, no fabricated evidence/commits. Agents propose small changes, run relevant checks, summarize actual results and blockers; human directs priorities and reviews changes. Independent agent review can be used for risky transactions/checker and final design; not mandatory blocking every milestone. Commit genuine coherent work with descriptive intent and tests where appropriate; no artificial history, no mandatory hooks/time-log tooling. Record approximate actual time spent based on real sessions for R3, disclose reasonable estimates. Never claim implementation or test success without execution.

**Approved descoping order (P2-7).** No fixed time budget is set. Apply these reductions in order only as actual remaining time requires; cuts 1 and 4 are applied (4 approved by the owner on 14 December 2026); 2, 3 and 5 are not:

1. Drop the secondary 500-account acceptance/illustrative benchmark (applied in v0.8.1).
2. Reduce outcome-unknown UI to one state: "outcome unknown — current state refreshed" (only after actual successful refresh; otherwise indicate refresh failure). Keep server outcome classification and no-blind-retry guarantee.
3. Drop the additional Sec-Fetch-Site check while retaining Host, Origin, strict JSON and no permissive CORS safeguards.
4. Drop optional OpenAPI generation (applied, M3-T06).
5. Reduce browser test matrix to three required R7 flows plus conflict review; retain all canonical evidence through appropriate tests/demos.

Do not cut canonical acceptance-criterion evidence, the independent checker, or the zero-incorrect-decisions gate. Record each actual cut in DECISIONS.md.

| Milestone | Deliverable and exit evidence |
|---|---|
| M0 — Foundation | Workspace, runtime/dependency pin and compatibility, shared schemas, quality/CI skeleton, README exact first line, agent guidance, initial genuine commit. Verify embedded patched SQLite and native driver install. |
| M1 — Domain & persistence | Pure resolver + independent model/property tests, migration/init, seed fixtures, STRICT tables/constraints/history triggers, coherent evaluation query, typed mapping. Real DB and round-trip tests. |
| M2 — Minimal API & risk spike | Real evaluation and representative committed plan/override edit, OCC/history transaction, minimal load + checker feasibility (D18). Record measured setup, query plans, settings, bottlenecks; finalize provisional targets before final benchmark or document justified amendment. Stop and reassess only if measured architecture/guarantee changes needed. |
| M3 — Complete API | Management/read/search/history contracts, error mapping, validation/no-store, local Host/origin safeguards, rollback/unknown outcome tests, all core API evidence. |
| M4 — Admin UI | Plans/accounts/check/history, typed editors, simulated identities, conflict/unknown/stale states; built same-origin UI and browser tests. |
| M5 — Core verification | Complete independent checker and 60 s mixed-load acceptance report, targeted concurrency/failure/property tests, security and browser flows, actual CI and clean checkout. Resolve defects, no target moving after final acceptance run. |
| M6 — Core handoff | README, DECISIONS.md ~2 pages max, evidence index/results, actual time report, release candidate verified. Preserve core baseline before optional work. |
| M7 — Optional S3 | If time permits, two-process evidence D18; no schema/architecture expansion. Rerun affected core checks. Reassess S2 and B1 independently only after core and S3. |
| M8 — Final release | Verify final committed state including any optional work, tag/release, repository access/link, actual time and deliberate cuts documented. |

**Definition of done.** Completed: code implements agreed core behavior with no known acceptance blockers, UI workflows usable, deliberate exclusions documented. Verified: every applicable canonical AC has actual passing automated test/repeatable demo/artifact inspection, D18 benchmark targets and independent correctness checked, additional non-inspectable claims have runnable evidence, CI/quality checks pass for final commit, known limitations accurately stated. Release-ready: clean checkout on documented supported environment runs init/build/start/verify from README; pinned deps, no secret/runtime DB, correct docs and evidence report, final commit identifiable and reviewer access available. Optional work only called complete with its own acceptance evidence; core never waits for optional stretch. If a gate fails, do not mark done; fix or explicitly report unresolved failure and any justified design change before re-verification.

**Handoff and release.** Root scripts per D12/D18; README starts exactly `reqs not read`, includes prerequisites/runtime, `npm ci`, `npm run db:init`, `npm run build`, `npm start`, canonical `http://127.0.0.1:<port>` URL/demo walkthrough, `npm run verify`, `npm run benchmark`, benchmark exit codes, correctness-only mode and reference-machine performance qualification, test rationale/evidence locations, supported environments and local security limitations, fresh DB instructions, optional S3 if implemented, known limitations. No Docker needed. CI passes on submitted main commit; tag e.g. `v1.0.0` or `submission-v1` after verification, include commit SHA and actual benchmark report for that commit/config, release instructions from clean checkout. No deployment service required. `DECISIONS.md` about two pages no more; explain direct reads/SQLite, the single-plan membership trade-off (D3), why allowed true with value zero is intentional, strong consistency and history-based revisions (finite single-writer benchmark evidence; competing writers tested separately), rejected alternatives/trade-offs, actual measured performance and limitations if verified, what more time would change and deliberate stretch cuts. Report approximate actual time in README/submission or DECISIONS.md without inventing it. Verify reviewer access to repo/history and send link; do not claim sent before actual action. User decides sharing optional transcripts. No final submission artifact is generated by this design alone.

**O30–O33 — Optional decisions.** S3 first after verified core; S2 and B1 reassess independently based on actual remaining time/evidence, not mandatory. S1 deferred; impact preview not required. No snapshot/outage mechanism, temporal schema or preview implemented/design-finalized now; B1 was selected later (O32). If considering S2, D8 safety boundaries require explicit degraded guarantee and latency target; if B1, require appropriate access control and reproducible IaC, not publicly exposing local demo. Material new guarantee, scope or cost requires user decision. Until then record cuts, not incomplete mandatory work.

**Final design review checkpoint.** Claude independently reviewed v0.8 and found no P0 blockers; the requested P1/P2 corrections are incorporated with technical adjustments recorded in revision history. D13–D19 remain selections under delegated authority, not independently re-reviewed v0.8.1 text. No further phase-by-phase reviewer dependency. Implementation, compatibility, performance and optional scope remain unverified/conditional.

## Open questions and decision register

This register retains resolved and unresolved questions in one place. It is a discussion agenda, not an implementation commitment. **Open** means a decision is still needed for core design; **Deferred decision** means intentionally revisit at the indicated phase; **Conditional** means resolve only if the relevant stretch or enhancement is undertaken. **Resolved** means the answer is now recorded in the named decision. **Selected** means a design answer is chosen under delegated engineering authority, not a claim of joint Claude agreement or verified implementation. Final independent review completed; amendments applied in v0.8.1. **Agreed** means accepted in reconciliation (D1–D12); later implementation and compatibility verification remain outstanding. Earlier agreed decisions (D1–D12) remain in force. Recommendations in this register are not newly agreed choices.

### 4. Technology stack — complete; reviewed

| ID | Status | Resolution / remaining verification |
|---|---|---|
| O01 | Agreed | Node.js 26 LTS, Fastify v5, REST/JSON over HTTP(S). Verify exact patch and compatibility; loopback-only local HTTP and production HTTPS. |
| O02 | Agreed | SQLite WAL, better-sqlite3, direct parameterized SQL, versioned migrations. Verify native portability, patched engine and early feasibility. |
| O03 | Agreed | TypeBox + official Fastify type provider + Ajv, shared inferred contracts, strict JSON bodies, transactional domain validation, conditional OpenAPI. |
| O04 | Agreed | React/Vite/Tailwind, declarative React Router, native fetch, local state, pessimistic mutation presentation, same-origin static serving. |
| O05 | Agreed | npm workspaces/ESM, Vitest/fast-check/RTL/Playwright, strict TypeScript, ESLint/Prettier, GitHub Actions, shared verification commands. |

### 5. Data models and interfaces

| ID | Status | Open question / decision needed |
|---|---|---|
| O06 | Selected (D13) | Six STRICT domain tables; sparse policy, JSON scalar values, explicit null/FK/check constraints, history snapshots and safe revision IDs; direct indexed coherent query and deterministic initialization boundary. Implementation and query performance unverified. |
| O07 | Resolved (D2) | Integers 0 through 2^53 − 1 inclusive, strict safe-integer validation, exact round-trip tests across SQLite, JavaScript and JSON. Zero is a valid grant; unlimited values are deferred. |
| O08 | Resolved (D5) | Token = change-history ID of the entry's last modification; seeded entries revision 0; committed history IDs never reused, gaps permitted, so delete/recreate cannot reuse a token. Competing creates are rejected by the uniqueness constraint. A conditional create succeeds if the entry is currently absent; intervening create/delete cycles are intentionally not detected. |
| O09 | Selected (D13–D14) | Optional trimmed nonblank reason 1–500 code points, history only; simulated actor nullable; reason transported in JSON, excluded from routine logs/evaluation. |
| O10 | Selected (D14) | REST GET evaluation, PUT conditional upsert, POST remove with JSON reason; discriminated grants/revokes; common mutation response, conflict/errors and no-store. Recovery and contention handling selected in D16 (O15–O18). |
| O11 | Selected (D13–D14) | Account search within name or ID, stable name/id offset pagination; global or subject-scoped history keyset pagination; bounded limits and strict query parsing. |

### 6. Component responsibilities

| ID | Status | Open question / decision needed |
|---|---|---|
| O12 | Selected (D15) | Explicit domain, persistence, evaluation/management service, HTTP and UI boundaries; narrow typed operations and one transaction owner; no generic repository or DI framework. |
| O13 | Selected (D15–D16) | Three admin flows with typed forms, per-row saves, simulated actor, history, stale/conflict/draft/unknown outcome and refresh handling. |
| O14 | Selected (D15) | Explicit offline db:init, versioned atomic schema/seed, checkpoint/close and atomic no-replacement publication, metadata, no silent reset; serving processes only open verified existing DB. |

### 7. Error handling and edge cases

| ID | Status | Open question / decision needed |
|---|---|---|
| O15 | Selected (D16) | Initial WAL FULL (OS sync limits; fullfsync recorded), 25 ms runtime busy timeout, 1000-page checkpoint, bounded payload/receive/client timeouts; 503 storage contention; tune after measurement. |
| O16 | Selected (D16) | Known rollback/rejection versus unknown outcome, safe outcome detail, reconcile current state/history, no blind retry or idempotency key. |
| O17 | Selected (D16) | Explicit conflict/validation matrix; O08 current absence rule retained; stale no-op/repeated remove conflict; one committed change/history. |
| O18 | Selected (D16) | Fail before listening on invalid init/config; invalid persisted policy fails closed; unhealthy connection quarantined; graceful shutdown and safe errors. |

### 8. Security, scalability and maintainability

| ID | Status | Open question / decision needed |
|---|---|---|
| O19 | Selected for core (D17) | Simulated unauthenticated actor; trusted local synthetic demo; strict origin/Host guards, no external exposure without actual access controls. |
| O20 | Selected for core (D17) | Loopback-only binding, exact Host and Origin, no permissive CORS/forwarded trust, JSON mutations, security headers; real external auth/TLS deployment conditional. |
| O21 | Selected (D17) | Safe structured logs, route templates, no sensitive body/reason/actor data, lightweight liveness/readiness and benchmark instrumentation. |
| O22 | Selected (D17) | Bounded global/subject history and other lists/payload, local WAL maintenance, SQLite-aware/offline backups, no history deletion, measured scale evolution. |

### 9. Testing strategy and runnable evidence

| ID | Status | Open question / decision needed |
|---|---|---|
| O23 | Selected (D18) | Custom Node/TypeScript open-loop real HTTP harness with bounded resources, distinct result/exit classifications, correctness-only mode and offline independent checker; no k6 integration needed. |
| O24 | Resolved (D6) | The current history-based policy revision is returned with every successful evaluation (including denial), read from the same committed snapshot as its inputs; no separate counter. Error responses need not include a revision. Per-entry conflict detection is preserved. Replay mechanics are selected in D18 (O26). |
| O25 | Selected (D18) | 60 s measured window, 10 s warmup, 2050/s offered for 2000/s achieved on the sole 100k-account acceptance workload, deterministic hot/random reads, 60 real alternating edits, both latency distributions, all-arrival accounting and separate checkpoint measurement; targets provisional pending feasibility. |
| O26 | Selected (D18) | Independent seeded model, intended mutation/history reconciliation, I4 final-state reconciliation, per-response complete state and read/write/read-read real-time ordering; controlled process/failure tests; AC evidence matrix. |
| O27 | Selected method; optional execution (D18) | Independent same-host processes, non-vacuous same-state equality and immediate post-commit visibility, concurrent model checks; claim S3 only on pass. |
| O28 | Selected (D18) | Shared verify/CI gates, built Chromium smoke, independent process tests, requirement-led coverage, separate controlled performance report and actual supported environments. |

### 10. Implementation plan and optional work

| ID | Status | Open question / decision needed |
|---|---|---|
| O29 | Selected (D19) | Milestone sequence, early risk spike, meaningful commits and AGENTS.md, approved ranked descoping order, actual time reporting, explicit done and clean-checkout release; no invented time budget. |
| O30 | Conditional — S2 | Decide whether to pursue S2 after verified core and S3, independently of B1. If pursued, define the meaningful outage scenario (management or storage), duration, latency expectations and runnable evidence; for storage snapshots define the safety boundary and maximum staleness, freshness verification/reporting, cutoff behavior, revocation risk, single-writer assumptions, commit/publication/recovery, cold-start behavior and any cross-instance consistency changes. Indefinite potentially stale serving is rejected. |
| O31 | Conditional — S1 | If temporal entitlements are reconsidered, define effective-period boundaries, overlaps, precedence, historical retention and whether historical queries mean policy effective then as known now or what the service actually answered then. |
| O32 | Selected — B1 | One private AWS server defined with Terraform, without containers, reached by SSH tunnel (O19–O20 amendment). Docker is not required for S3 on one host. |
| O33 | Conditional — enhancement | Decide whether an informational plan impact preview is worth adding after required workflows. It is not a requirement or an agreed feature. |

**Next checkpoint:** Final review amendments complete. Begin implementation when authorized, starting with M0 compatibility and then early M2 feasibility. O30–O33 remain conditional; optional scope cannot block core. No implementation or benchmark claims yet.

## Submission constraints \| R3, Q1, Q2

The canonical submission and quality obligations are in `REQUIREMENTS.md` (R3, Q1, Q2); track each acceptance criterion in the final verification checklist. Deliver a runnable application meeting R1, R2 and R4–R7, send the reviewer a repository link with access to commit history, `README.md` and `DECISIONS.md`, and state roughly how long was actually spent (approximate reporting; no time-tracking tooling is mandated). `README.md` must give enough information to run the application; its very first line must be exactly `reqs not read`. `DECISIONS.md` must be about two pages, no more, covering key architectural choices, alternatives considered and rejected, accepted trade-offs, what would change with more time, and deliberate scope exclusions. AI coding-agent use is expected; preserve meaningful commit history showing how the work was directed. Sharing prompts/transcripts is optional.

Include discoverable tests and rationale, runnable evidence for claims that cannot be established by code inspection, enforced quality checks, and reproducible run/verify/release instructions. Define done explicitly in the implementation plan: completed, verified and release-ready work, with every applicable core acceptance criterion verified and deliberate optional scope cuts documented. Checks and handoff steps are selected in D18–D19 (O28–O29). This checkpoint is not the final `DECISIONS.md` or a report of implementation results.

## Revision history

- v0.1 — Consolidated D1–D11 and proposed D12.
- v0.2 — Adopted nine amendments from the design comparison: unordered enums; override reasons and optional contract/ticket references; append-only history verification; deterministic seeds and UTC timestamps; preferred BEGIN IMMEDIATE writes and single-query evaluation; fast-check; conditional OpenAPI generation. Global policy revision remains deferred, and load-testing tool selection is now explicitly deferred.

- v0.3 — Recorded the agreed outage safety amendment (no indefinite potentially stale serving, explicit safety boundary and freshness, reject writes during outages, reconcile before recovery). Added a consolidated open-question register grouped by remaining phases; no unresolved choices were finalized.

- v0.4 — Incorporated the agreed canonical requirements review. Updated the requirements baseline and submission obligations; made mutation reasons optional and history-only, deferred contract/ticket references, clarified optimistic concurrency and ambiguous write outcomes; retained linearizability with stronger evidence obligations; clarified provisional performance targets, early feasibility testing and all-response mixed-load verification; retained S3-first prioritization and independent S2/B1 reassessment. Refined existing open questions without adding or renumbering IDs or finalizing pending technology, schema, API, UI, security or testing choices.

- v0.5 — Finalized Phase 4 / D12 after agreement on O01–O05: runtime and HTTPS boundary, SQLite/driver/direct SQL, TypeBox and strict layered validation, frontend stack and safe mutation presentation, repository/testing/quality/CI tooling. Retained all prior domain, consistency, workload and scope decisions; clarified related later-phase questions without resolving O06–O33. Dependency pins and feasibility remain unverified. Paused before Phase 5 for independent review.

- v0.6 — Consolidated the ChatGPT v0.5 and Claude designs using the agreed reconciliation decisions: linearizability retained; history change IDs as per-entry revisions and as the current policy revision returned with every evaluation (seed = revision 0, no separate counter); integers 0 to 2^53 − 1, unlimited deferred; optional history-only reasons; 100k primary and 500 secondary workloads; trusted local demo with unauthenticated simulated identities; append-only history triggers; absence-cycle question closed; approximate time reporting. Added D13–D14 (proposed data model and interfaces) from the Claude design. Resolved O07, O08, O24; O19 partly resolved.

- v0.6.1 — Applied consolidation review corrections: six-table count; resolved numeric bounds and absence-cycle references; conditional OpenAPI; policy revision required on successful evaluations including denials, not on error responses. Clarified committed history ID non-reuse without requiring contiguous IDs. Added outstanding data-model, interface, initialization and local browser-origin security considerations to existing questions. D13–D14 remain proposed; no Phase 5 proposals finalized. Designated `TECHNICAL_DESIGN.md` as the single working document.

- v0.7 — Selected D13–D14 under delegated engineering authority: six STRICT tables, JSON scalar storage, safe revisions, append-only safeguards, coherent catalog-inclusive evaluation query, history metadata, bounded search/pagination, explicit grant/revoke and removal contracts. O06/O09/O10/O11 selected pending independent review; O07/O08/O24 remain resolved. Later phases remain open. No implementation or benchmark claims.

- v0.8 — Completed core design selections D15–D19 under delegated authority (O12–O23/O25–O29): component/UI/init, errors and recovery, local security and operations, load harness and independent real-time checker, acceptance evidence, CI, delivery and release. Preserved D1–D12 and D13–D14 selected choices, resolved O07/O08/O24, and conditional O30–O33. Removed phase-by-phase reviewer gates; final independent review recommended. Published Node release checked, installation/implementation/benchmarks unverified. No fixed implementation budget or optional execution commitment.


- v0.8.1 — Applied final independent review (no P0 findings). P1-1 clarified seed ID format; rejected the defect premise because `[a-z0-9._-]` already includes underscore. P1-2 bounded global history API and independent I4 final-state check; P1-3 removed secondary benchmark; P1-4 explicit strict Ajv settings and negative tests; P1-5 distinguish confirmed lock failure from conflict and measure commit latency. P2-1 added I1–I6; P2-2 truncated seed WAL, report observable checkpoint counts (automatic count may be unavailable) and separate checkpoint-cost measurement; P2-3 narrowed OS-dependent durability claim; P2-4 allow exact loopback aliases and explicit IPv4 proxy; P2-5 separate benchmark result categories/exit codes and correctness-only mode; P2-6 adopted offline temporary build with atomic **no-replacement hard-link publication**, not ordinary rename (which can overwrite on POSIX); P2-7 recorded owner-approved ordered cuts, only cut 1 applied. P3-1 dropped Location rather than adding entry GETs; P3-2 retained Sec-Fetch-Site until cut 3 is needed; P3-3 deferred cross-table type triggers to avoid duplicating authoritative domain validation (I2 tested); P3-4 selected canonical unsigned integer wire syntax and source-aware validation; P3-5 automated exact README line, kept DECISIONS.md approximately two-page artifact review rather than arbitrary word limit; P3-6 documented naming/unknown precedence; P3-7 added decisions documentation guidance; P3-8 corrected register wording. No requirements changed; no implementation, dependency, benchmark or security verification claimed. M0/M2 still verify native compatibility, serializer overhead, event-loop stalls and client keep-alive behavior.

- v0.8.2 — Owner reaffirmed Option A: one plan per customer. Documented rejected multiple-plan alternatives, aggregation trade-offs and future migration path in D3, and recorded the decision in the draft `DECISIONS.md`. No schema, API, consistency, scope or requirement changes; implementation remains unverified.

- v0.8.3 — Owner approved the M2 gate and the D7 amendment: provisional performance targets made final, unchanged; reference machine and benchmark validity minima recorded.
- v0.8.4 — Owner accepted the Node HTTP agent as the M5 load client, amending O23.

- v0.8.5 — Owner approved, after trying the app: the account detail response carries each capability’s current value from the evaluation resolver (D14), and the identity picker starts on the first configured identity instead of offering None (O13).

- v0.8.6 — Owner approved: plans carry a read-only description (D13, D14, migration 003), and the demo seed (generator version 3) is written so that its plans step up from Free to Enterprise. The acceptance seed is byte-for-byte unchanged, at generator version 1.

- v0.8.7 — Owner approved B1 as a private cloud server: an amendment to O19–O20 allows it, reached only through an SSH tunnel with the application still bound to loopback (O32: AWS, Terraform). Public exposure remains ruled out.

- v0.8.8 — Owner asked, after trying the app, for account search to match text anywhere in the name or ID rather than a name prefix or exact ID (O11), and for the account list to say which page of how many, so its response carries the total (D14).
- v0.8.9 — Owner asked, after trying the app, for no Edit on a plan’s yes/no grant, where saving could change nothing (O13). Account overrides keep it, to switch between grant and revoke.
- v0.8.10 — Record brought up to date, no behavior change: D19 marks cut 4 (OpenAPI) applied; D14 names the protocol error codes approved on 13 December.
