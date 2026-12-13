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
| `errors.ts` | `{error: {code, message, details}}` with per-code details, `details.outcome` (`not_committed`/`unknown`), `ValidationIssue`, `ERROR_STATUS` map | D14, D16 O16–O18 |
| `http.ts` | `/v1` route templates and percent-encoding path builders; path-parameter schemas; string-typed query schemas plus `parseAccountListQuery`/`parseHistoryListQuery` (defaults, ranges, subject pairing, every issue reported); `no-store`; `x-acting-as` header name | D14, O03, O11 |

Every object schema, including every union branch, sets `additionalProperties: false`. A meta-test checks this over all exported schemas.

## Contract clarifications made under delegated authority

These choices fill in detail that D14 leaves open. None changes a selected decision. They are proposed for a DECISIONS.md entry at the M0 tracker update.

1. **Evaluation response is a four-branch union.** It ties `source`, `override`, `plan.grant`, `allowed` and `value` together, so impossible combinations cannot be represented (for example: allowed with `null`, default deny with `0`, or source `plan` with an override present). The D14 example validates unchanged. Two rules stay non-structural, for the resolver and its tests: the value equals the winning grant's value, and the value matches `type`.
2. **Protocol error codes.** D14 says standard HTTP protocol errors use "the corresponding status with consistent safe envelope", but does not name codes. Added: `route_not_found` (404), `forbidden` (403), `request_timeout` (408), `payload_too_large` (413), `unsupported_media_type` (415). Malformed JSON remains `validation_failed`. M3-T05 may refine the guard status through a recorded contract change.
3. **Per-code error details.**
   - `validation_failed`: `{issues: [≥1], outcome?: "not_committed"}`.
   - `*_not_found`: `{outcome?: "not_committed"}`.
   - `already_exists`: `{currentEntry: entry, outcome: "not_committed"}`, where the entry is never `null`.
   - `revision_conflict`: `{currentEntry: entry | null, outcome: "not_committed"}`.
   - `storage_unavailable` / `internal_error`: `{outcome?: "not_committed" | "unknown"}`.
   - Protocol codes: `{outcome?: "not_committed"}`.
   - `outcome` is omitted on non-mutation requests, so details stay empty when there is nothing to add.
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
| Positive/negative schema fixtures, two validators | `npx vitest run packages/shared` (`contracts.test.ts`) | 213 cases across 23 schemas (70 accepted, 143 rejected), plus a coverage check. Ajv 8.20.0 configured per O03 with `strict: true` and TypeBox `Value.Check` both agree on every case. Covers mixed grant/revoke union fields, extra fields, null vs zero (`expectedRevision` `null` vs `0`, denied `null` vs allowed `0`), and max tokens (identifier 128, integer 2^53−1, name 200 and reason 500 astral code points). |
| Structural meta-tests | `structure.test.ts` | 342 tests. Every exported schema rejects unknown properties at every object node, uses only plain JSON Schema keywords (no defaults, formats or refs), compiles under Ajv strict mode and is plain JSON. Literal lists match their unions. Every error code has a status and is accepted by the envelope. Two Fastify-default negative controls. |
| Helpers and properties | `helpers.test.ts` | 48 tests. Canonical token accept/reject lists. fast-check properties: every safe integer round-trips exactly; every integer above 2^53−1 is rejected without rounding; an accepted token is always the canonical spelling of its value; `normalizeReason` never yields text outside the stored-reason rule. Query parsing covers defaults, ranges, subject pairing and issue paths. Path builders match route templates and percent-encode. |
| Type inference | `types.test.ts` and `tsc -p packages/shared` | 7 tests. Inferred types equal the D14 shapes. Optional `reason` is absent rather than `undefined` (`exactOptionalPropertyTypes`). `EvaluationResponse` narrows `value` on `allowed` and `plan.grant` on `source`. Capability options follow `type`. History snapshots follow subject and operation. Error codes are a closed set. |
| Source resolution without `dist` | `rm -rf packages/shared/dist`, then `npx vitest run packages/shared` and `npm run typecheck` | 611/611 passed; typecheck exit 0. Tests and typecheck use `src` through the `source` condition. |
| Contract mutation check | Temporarily loosen `src`, run the shared tests, restore (scratch script) | Each loosening was caught: objects accept extra properties → 78 failures; revoke snapshot accepts a value → 1 failure (a history fixture was then added, so it is now caught in two places); integer upper bound removed → 4 failures; default deny accepts `0` → 1 failure. Sources restored, and `git status` was confirmed afterwards. |
| Full gate | `npm run verify` | **exit 0**: README, Prettier, typecheck ×5, ESLint 0 problems, Vitest 6 files / 638 tests, probes, build (shared `dist` emitted). |
| Lint | `npx eslint packages/shared --max-warnings=0` | 0 problems. |

## Downstream finding for M2-T01: serializing the evaluation union

This was an exploratory probe in the ignored `var/probes/`, not application code. A Fastify 5.12.9 route with `response: {200: EvaluationResponse}` and the default serializer gave:

- **Four valid branches:** 200, and the parsed body equals the input exactly. A zero value survives.
- **Response object with an extra `reason`/`actor` field:** 500. fast-json-stringify picks a union branch by validating against strict branches, so nothing leaks, but the response fails instead of being stripped. The service must return exactly shaped objects.
- **Impossible state** (allowed with `null` value): 500.
- **Cost:** about 0.8 µs per serialization, against about 0.2 µs for plain `JSON.stringify`. This was a single warm loop and is indicative only.

M2-T01 should:

1. map serializer failures into the safe error envelope, since Fastify's default 500 body is not our envelope;
2. confirm this cost is negligible in the evaluation latency budget.

O03's "no extra response-validation pass on the hot path" still holds, because the branch check is part of serialization. Without it, the alternative would be a hand-flattened duplicate schema, which O03 rules out.

## Not done here

No HTTP wiring, resolver, persistence or browser code (TASKS out of scope). No OpenAPI generation. Linux x64 has not been run; it is pending CI, as for M0-T03 and M0-T04.
