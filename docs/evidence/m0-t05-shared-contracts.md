# M0-T05 — Shared wire/domain contracts

- **Date:** 2026-12-13
- **Environment:** E1 (macOS 14.4.1 arm64, Node 26.15.0, npm 11.21.3)
- **Run by:** implementing agent. These are the implementer's own checks; independent review and owner approval are pending.

## What is delivered

`packages/shared/src` holds TypeBox 1.4.9 schemas with inferred types. It has no SQL, server, browser or runtime-configuration dependency (lint-enforced by M0-T04), and nothing from the API domain or persistence is imported.

| Module | Contents | Design |
|---|---|---|
| `primitives.ts` | Identifier grammar `^[a-z0-9][a-z0-9._-]{0,127}$` (plan, account, capability and actor IDs); safe-integer revision, policy revision and history ID; `BenefitValue` (`true`, integer 0..2^53−1, nonblank enum string ≤128 code points); name ≤200, description ≤1000, enum options (nonempty, distinct); request `Reason`; UTC timestamp; page limits; `strictObject` helper | D2, D13, O07, O09, O11 |
| `text.ts` | Canonical unsigned decimal check/parse (`0` or `[1-9][0-9]*`, safe range, never rounds); code-point counting; `normalizeReason` (trim, 1–500 code points, no NUL, well-formed Unicode); `normalizeSearch` (trim, ≤200, no NUL) | D13, O09, O11 |
| `catalog.ts` | `Capability` discriminated by `type` (enum ⇒ options array; boolean/integer ⇒ `null`); `PlanSummary`; `AccountSummary` | D13, D14 |
| `policy.ts` | Plan and override snapshots; `GrantEntry`; `OverrideEntry` (grant with value / revoke without value); `HistoryEntry` discriminated by subject kind × operation, so `before`/`after` presence and snapshot shape are structural | D1, D2, D13 O09, D14 |
| `evaluation.ts` | `EvaluationResponse` as a union of the four resolution paths (override grant, override revoke, plan grant, default deny) | D1, D4, D14, O24 |
| `management.ts` | All D14 list/detail responses; `PlanGrantPutRequest`; `OverridePutRequest` (strict grant/revoke union); `RemoveRequest`; route-specific mutation responses | D5, D14, O08–O11 |
| `errors.ts` | `{error: {code, message, details}}`: `ReadErrorResponse` (no `outcome`), `PlanGrantMutationErrorResponse` and `OverrideMutationErrorResponse` (`outcome` always present; route-specific `currentEntry`), the generic `ErrorResponse` union, `ValidationIssue`, `ERROR_STATUS` map | D14, D16 O16–O18 |
| `http.ts` | `/v1` route templates and path builders that throw on any argument outside the identifier grammar; path-parameter schemas; string-typed query schemas plus `parseAccountListQuery`/`parseHistoryListQuery` (defaults, ranges, subject pairing, every issue reported); `no-store`; `x-acting-as` header name | D14, O03, O11 |

Every object schema, including every union branch, sets `additionalProperties: false`. A meta-test checks this over all exported schemas.

## Contract clarifications made under delegated authority

These choices fill in detail that D14 leaves open. None changes a selected decision. They are proposed for a DECISIONS.md entry at the M0 tracker update.

1. **Evaluation response is a four-branch union.** It ties `source`, `override`, `plan.grant`, `allowed` and `value` together, so impossible combinations cannot be represented (for example: allowed with `null`, default deny with `0`, or source `plan` with an override present). The D14 example validates unchanged. Two rules stay non-structural, for the resolver and its tests: the value equals the winning grant's value, and the value matches `type`.
2. **Protocol error codes.** D14 says standard HTTP protocol errors use "the corresponding status with consistent safe envelope", but does not name codes. Added: `route_not_found` (404), `forbidden` (403), `request_timeout` (408), `payload_too_large` (413), `unsupported_media_type` (415). Malformed JSON remains `validation_failed`. M3-T05 may refine the guard status through a recorded contract change.
3. **Read and mutation error schemas.** D14 requires mutation errors to add `outcome`, and D16/O16 says the response "explicitly indicates" it. So routes declare one of three error schemas (review finding F2):
   - **Reads** (`ReadErrorResponse`) carry no `outcome`:
     - `validation_failed` has `{issues: [≥1]}`;
     - not-found, storage, internal and protocol codes have `{}`.
   - **Mutations** (`PlanGrantMutationErrorResponse`, `OverrideMutationErrorResponse`) always carry `outcome`:
     - `validation_failed` has `{issues, outcome: "not_committed"}`;
     - `*_not_found` has `{outcome: "not_committed"}`;
     - `already_exists` has `{currentEntry: entry, outcome: "not_committed"}`, where the entry is never `null`;
     - `revision_conflict` has `{currentEntry: entry | null, outcome: "not_committed"}`;
     - `storage_unavailable` / `internal_error` have `{outcome: "not_committed" | "unknown"}`;
     - protocol codes have `{outcome: "not_committed"}`.
   - `currentEntry` is the route's own entry type: `GrantEntry` on plan routes, `OverrideEntry` on override routes. Remove never returns `already_exists`.
   - `ErrorResponse` is the union of all three, for generic client handling.
4. **Route-specific mutation responses** within D14's common shape:
   - Plan PUT has `entry: GrantEntry`.
   - Override PUT has `entry: OverrideEntry`.
   - Remove has `changed: true, entry: null`. D14 says "Remove returns entry null; changed true".
5. **Validation issue path** is a JSON Pointer into the request viewed as `{params, query, headers, body}`, for example `/body/value` or `/query/limit`.
6. **Actor IDs** use the identifier grammar, so they are header-safe. Membership in the configured list remains an API check.
7. **History `at`** uses `Date.prototype.toISOString()` form (`YYYY-MM-DDTHH:mm:ss.sssZ`).
8. **Reason and search text** must be well-formed Unicode: lone surrogates are rejected, because they cannot round-trip through UTF-8 storage. JSON Schema cannot express "1–500 code points after trimming", so:
   - the `Reason` schema rejects only blank text and NUL;
   - the API must apply `normalizeReason` after schema validation, and store its trimmed result.
   - The schema patterns are linear-time.
9. **TypeBox 1.x infers `readonly` properties.** This suits wire types (received payloads cannot be mutated by accident), and the type tests assert it.

## Left to other layers (stated in the code and fixtures)

- **Capability-specific value rules.** Type-matching and enum membership are domain rules (M1-T01). Structurally, `value: "5"` or `"true"` is a valid enum string; the domain must reject it for an integer or boolean capability. The fixtures label these cases.
- **Canonical numeric token syntax.** JSON Schema sees parsed numbers. `1.0`, `-0` and `1e0` parse to integers and pass the structural integer check, so the M2 source-aware body parser (D13, probe from M0-T02) must reject them with `isCanonicalUnsignedDecimal`. Query parameters stay strings, so the schema pattern and parser reject them already.
- **Ajv configuration.** Two negative controls show Fastify's default Ajv options (`coerceTypes: 'array'`, `removeAdditional: true`) coerce `"3"` to `3` and silently strip unknown properties for these schemas. M2 must configure Ajv per O03 (`coerceTypes`, `useDefaults`, `removeAdditional` all `false`).

## Checks actually run (E1)

| Check | Command | Result |
|---|---|---|
| Positive/negative schema fixtures, two validators | `npx vitest run packages/shared` (`contracts.test.ts`) | 251 cases across 25 schemas (82 accepted, 169 rejected), plus a coverage check. Ajv 8.20.0 configured per O03 with `strict: true` and TypeBox `Value.Check` both agree on every case. Covers mixed grant/revoke union fields, extra fields, null vs zero (`expectedRevision` `null` vs `0`, denied `null` vs allowed `0`), max tokens (identifier 128, integer 2^53−1, name 200, enum option 128 and reason 500 astral code points), required/forbidden `outcome`, and route-specific conflict entries. |
| Structural meta-tests | `structure.test.ts` | 342 tests. Every exported schema rejects unknown properties at every object node, uses only plain JSON Schema keywords (no defaults, formats or refs), compiles under Ajv strict mode and is plain JSON. Literal lists match their unions. Every error code has a status and is accepted by the envelope. Two Fastify-default negative controls. |
| Helpers and properties | `helpers.test.ts` | 59 tests. Canonical token accept/reject lists. fast-check properties: every safe integer round-trips exactly; every integer above 2^53−1 is rejected without rounding; an accepted token is always the canonical spelling of its value; `normalizeReason` never yields text outside the stored-reason rule. Search rejects NUL and lone surrogates. Query parsing covers defaults, ranges, subject pairing and issue paths. Every path builder throws on `.`, `..`, `%2e%2e`, slashes, uppercase and empty input. The full `ERROR_STATUS` map is checked. |
| Type inference | `types.test.ts` and `tsc -p packages/shared` | 8 tests. Inferred types equal the D14 shapes. Optional `reason` is absent rather than `undefined` (`exactOptionalPropertyTypes`). `EvaluationResponse` narrows `value` on `allowed` and `plan.grant` on `source`. Capability options follow `type`. History snapshots follow subject and operation. Mutation errors require `outcome`, read errors have none, and conflict entries are route-specific. Error codes are a closed set. |
| Source resolution without `dist` | `rm -rf packages/shared/dist`, then `npx vitest run packages/shared` and `npm run typecheck` | After corrections: 669/669 passed and typecheck exit 0, with `dist` confirmed absent. Before corrections: 611/611 passed. Tests and typecheck use `src` through the `source` condition. |
| Contract mutation check | Temporarily loosen `src`, run the shared tests, restore (scratch script) | Each loosening was caught: objects accept extra properties → 78 failures; revoke snapshot accepts a value → 1 failure (a history fixture was then added, so it is now caught in two places); integer upper bound removed → 4 failures; default deny accepts `0` → 1 failure. Sources restored, and `git status` was confirmed afterwards. |
| Full gate | `npm run verify` | **exit 0** after review corrections: README, Prettier, typecheck ×5, ESLint 0 problems, Vitest 8 files / 730 tests, probes, build. (Original M0-T05 run: 6 files / 638 tests.) |
| Serialization | `serialization.test.ts` with fast-json-stringify 7.4.1 (Fastify's serializer) | 8 tests: the four evaluation branches and a zero-value no-op round-trip exactly; a response with extra `reason`/`actor` fields and impossible decisions throw instead of emitting anything; a mutation conflict keeps `outcome` and a `null` entry. |
| Lint | `npx eslint . --max-warnings=0` | 0 problems. |

## Downstream finding for M2-T01: serializing the evaluation union

`serialization.test.ts` reproduces this; it replaced an earlier scratch probe. fast-json-stringify picks a branch of the evaluation union by validating against the strict branches. As a result:

- a response object with an extra field, or an impossible decision, throws (Fastify returns 500) instead of being emitted, so nothing leaks;
- the service must return exactly shaped objects;
- M2-T01 must map serializer failures into the safe error envelope, since Fastify's default 500 body is not our envelope.

**Cost.** The scratch probe measured about 0.8 µs per serialization, against about 0.2 µs for plain `JSON.stringify`. That was a single warm loop and is indicative only; M2-T01 and M2-T05 measure it in the real latency budget.

**O03 question.** Whether this branch check counts as the per-response validation O03 defers is an M2-T01 decision. The alternative, a hand-flattened duplicate schema, is ruled out by O03.

## Not done here

No HTTP wiring, resolver, persistence or browser code (TASKS out of scope). No OpenAPI generation. Linux x64 has not been run; it is pending CI, as for M0-T03 and M0-T04.

## Review corrections (independent review, 2026-12-13)

The independent M0 review recommended corrections. Findings and dispositions for this task:

| Finding | Disposition | Change |
|---|---|---|
| F2: mutation errors not required to carry `outcome`; conflict entries not route-specific | Fixed | Read and per-route mutation error schemas, with negative fixtures and type tests (see item 3 above) |
| F3: path builders let `.`/`..` change the route | Fixed | Builders validate every argument against the identifier grammar and throw `TypeError`; regression tests for `.`, `..`, `%2e%2e` and others |
| F4: ten weakenings survived the tests | Fixed | Negative fixtures or assertions for each: `already_exists` outcome, protocol `unknown` outcome, empty issue message, account-history update/create/delete presence, actor grammar, override PUT `entry: null`, search lone surrogates, full status map, enum 128/129 boundary, route-specific conflict entry |
| F8: contract additions need owner decision | Escalated | Protocol codes (including 403 `forbidden`), actor grammar, well-formed Unicode rule, and whether the union branch check is acceptable on the hot path (M2-T01) |
| Serialization probe not reproducible | Fixed | Committed as `serialization.test.ts` |

**Mutation re-check after corrections.** The check ran in a throwaway copy, with a scratch script applying one change at a time. All 19 weakenings were caught:

- the reviewer's 10 survivors, adapted to the corrected code;
- 2 for the F2 outcome rules;
- 1 for F3;
- 6 for the M0-T04 import enforcement.

## Owner clarifications (2026-12-13)

The owner approved the contract additions with clarifications. Two exposed defects, both fixed:

- **Unpaired surrogates were accepted** by every text schema (`Name`, `Description`, `Reason`, `StoredReason`, enum values); only the reason and search helpers rejected them. The earlier "well-formed Unicode" statement was too broad. Both text patterns now exclude unpaired surrogates, with or without the regex `u` flag, with fixtures, a property test and a long-input timing test.
- **A mutation `request_timeout` was forced to `not_committed`.** It may now be `unknown` or `not_committed`; other protocol rejections stay `not_committed`.

Result: `npx vitest run packages/shared` 707/707; typecheck and ESLint clean. The counts earlier in this report predate this change. Remaining obligations for M1–M4 are listed in `DECISIONS.md`.

