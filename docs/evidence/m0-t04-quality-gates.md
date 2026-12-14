# M0-T04 — Base quality gates and CI

- **Date:** 2026-12-13
- **Environment:** E1 (macOS 14.4.1 arm64, Node 26.15.0, npm 11.21.3)
- **Run by:** implementing agent. These are the implementer's own checks; owner approval is pending.

## What is enforced

| Gate | Mechanism | Design reference |
|---|---|---|
| README first line | `scripts/check-readme-first-line.ts` compares raw bytes: exactly `reqs not read`, no BOM, no leading or trailing whitespace, no CR. Unit-tested in `tests/tooling/readme-first-line.test.ts` (13 tests, including the real README). | R3.4, O28 |
| Formatting | Prettier 3.10.2 (`.prettierrc.json`). Markdown is excluded so canonical documents stay byte-identical. | O05 |
| Strict TypeScript | `tsconfig.base.json`: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `forceConsistentCasingInFileNames`, `noImplicitOverride`, `verbatimModuleSyntax`, `erasableSyntaxOnly`. Five projects are checked: shared, api, web, the web build config, and root scripts/tests/benchmarks. | O05, TASKS M0-T04 |
| Lint | ESLint 10.17.0 + typescript-eslint 8.75.0 `recommendedTypeChecked`, plus: `strict-boolean-expressions` (no numeric or string truthiness, since zero is a valid grant, D2), `switch-exhaustiveness-check`, `no-non-null-assertion`, `consistent-type-imports`, `no-unused-vars`, justified `@ts-expect-error` only, `eqeqeq`, unused disable directives reported as errors, `no-console` in application source, React Hooks `recommended-latest` for web, no `.only`/`.skip` in tests. `--max-warnings=0`. | O05 |
| Module boundaries | `@typescript-eslint/no-restricted-imports`: `packages/shared/src` has no Node, server, UI or app imports; `apps/api/src/domain` has no Node, server, persistence, HTTP or services imports; `apps/web/src` has no server or Node imports. | D15/O12, AGENTS.md §3 |
| Oracle independence | Same rule for `tests/reference/**` and `benchmarks/checker/**`: no `@solovis/api`, `@solovis/web` or `apps/**` imports, and **type-only** imports from `@solovis/shared` (package name or relative path into `packages/shared`). Unrelated test infrastructure (for example `tests/browser`, `benchmarks/load`) is not restricted. | TASKS M0-T04, O26, AGENTS.md §3 |
| Tests | Vitest 5.1.2 (`allowOnly: false`, `passWithNoTests: false`); workspace packages resolve from TypeScript source through the `source` condition, so tests never run against stale `dist/`. fast-check is installed for M1 property tests. | O05, O28 |
| Coverage | `npm run test:coverage` (V8): text, HTML and JSON summary in ignored `coverage/`. No arbitrary threshold, per O28. | O05, O28 |
| Probes | SQLite compatibility, source-aware JSON parsing and stack smoke run inside `verify`, so CI re-executes them on Linux x64. | M0-T02/T03 |
| Build | shared → api (`tsc`) → web (`tsc --noEmit` + `vite build`) | O05 |
| CI | `.github/workflows/ci.yml`: `ubuntu-24.04`; Node from `.nvmrc`; `npm ci`; `npm run verify`. Runs on push to `main` or a milestone branch (`m0-…`), pull requests and manual dispatch. `actions/checkout` v7.0.1 is pinned to `3d3c42e5aac5ba805825da76410c181273ba90b1` and `actions/setup-node` v7.2.0 to `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` (tag SHAs resolved via the GitHub API on 2026-12-13). Permissions `contents: read`; `persist-credentials: false`. | O28 |

Browser-specific setup (Playwright) is deferred to M4-T01 as the task scope says. The `db:init`, `start`, `dev`, `test:e2e`, `test:concurrency` and `benchmark` commands are listed in the README as planned, not implemented. No placeholder script claims to pass.

## Checks actually run (E1)

| Check | Command | Result |
|---|---|---|
| Full gate on the current scaffold | `npm run verify` | **exit 0**: README OK; Prettier "All matched files use Prettier code style!"; typecheck ×5 exit 0; ESLint 0 problems; Vitest 2 files, 27 tests passed; probes passed (SQLite, parser, stack); build OK |
| Negative checks | `npm run verify:negative` (temporary copy of the working tree + `npm ci`; repository untouched) | **exit 0**, 7/7 as expected (see table below) |
| Forbidden-import enforcement | `tests/tooling/import-restrictions.test.ts`, with the real ESLint config loaded through the ESLint API | 14 tests pass. 6 forbidden imports each produce exactly one oracle-restriction error. 2 type-only shared imports and 2 unrelated-infrastructure imports produce none. Boundary rules fire for shared, web and domain, and web may import shared. |
| Coverage command | `npm run test:coverage` | exit 0; report generated in `coverage/` (ignored by git) |

### Negative check results

| Case | Verify exit | Failing step | Expected |
|---|---|---|---|
| Clean tree | 0 | — | pass |
| README first line has trailing space | 1 | `check:readme` | `check:readme` |
| Unformatted source file | 1 | `format:check` | `format:check` |
| Type error | 2 | `typecheck` | `typecheck` |
| Lint error (`if (limit)` on `number \| undefined`) | 1 | `lint` | `lint` |
| Oracle file (`tests/reference/`) imports `apps/api` | 1 | `lint` | `lint` |
| Failing test | 1 | `test` | `test` |

The deliberate forbidden-import fixture exists only inside the temporary copy and is removed with it. The permanent negative test is `tests/tooling/import-restrictions.test.ts`.

## CI status

**Pending.** The workflow exists but has **never run**: the private GitHub repository has not been created, and pushes need owner authorization. M0 may pass with CI explicitly pending (TASKS M0-T04 acceptance), but actual CI is mandatory by M5 and release. Once hosting exists, the first run also provides the Linux x64 evidence for M0-T03.

## Review corrections (independent review, 2026-12-13)

**F1 (Medium, fixed): the oracle import restriction could be bypassed.** The reviewer showed that oracle files could reach production code or shared values with every gate green, by these routes:

- dynamic `import()`;
- `require` or `createRequire`;
- paths through `node_modules` symlinks;
- deep `@solovis/api/...` paths;
- `.mts` files, which were not linted;
- a bridge module that re-exports production code.

Changes:

- **`eslint.config.js`:**
  - TypeScript rules now cover `.mts`/`.cts`, and JS rules cover `.mjs`/`.cjs`.
  - Oracle rules apply to every source extension under `tests/reference` and `benchmarks/checker` (single source: `scripts/lib/oracle-dirs.ts`).
  - Patterns are unanchored (`**/@solovis/api/**`, `**/@solovis/shared/**` type-only, `**/apps/**`, `**/packages/shared/**` type-only), and `**/node_modules/**` is added.
  - Loader modules are banned: `module`, `vm`, `worker_threads`, `child_process`.
  - In oracle files, `no-restricted-syntax` bans `import()`, `require()`, `import x = require()` and `import()` types, and `no-restricted-properties` bans `process.getBuiltinModule` and `module.createRequire`.
  - The focused-test ban is repeated in the oracle block, so the later block does not drop it.
- **`scripts/lib/oracle-imports.ts`** with `tests/tooling/oracle-independence.test.ts` (22 tests):
  - It follows the runtime import graph transitively from every oracle file, with TypeScript module resolution and real paths.
  - It reports any route to `apps/`, any value import of `packages/shared`, unresolvable local imports, non-literal dynamic loads and loader APIs. Type-only imports are not followed.
  - It runs on the real repository (currently 0 oracle files, 0 violations), and on a fixture workspace with 19 oracle cases plus a checker bridge chain. That workspace includes `node_modules` workspace symlinks and `.mts`/`.cts`/`.mjs` files.
- **`tests/tooling/import-restrictions.test.ts`:** 12 new lint regression cases, one per bypass route, now 26 tests.

**Mutation re-check.** These were applied one at a time in a throwaway copy, and each made the tooling tests fail:

- removing the `import()` ban;
- removing the `node_modules` pattern (after a node_modules-only alias case was added);
- narrowing oracle globs to `.ts`/`.tsx`;
- stopping the checker from following bridges;
- ignoring loader modules;
- treating inline type imports as values.

**F9 dispositions:**

- **Not changed: `verify:negative` copies untracked files** (`git ls-files --cached --others --exclude-standard`). This is deliberate: it checks the working tree before a commit, and CI runs `npm run verify` on the committed tree.
- **Kept as is: failure detection by npm step name.** The reviewer confirmed each fixture triggers only its intended rule.

**Results after corrections (E1):**

- `npm run verify`: exit 0, Vitest 8 files / 730 tests, ESLint 0 problems.
- `npm run verify:negative`: exit 0, 7/7 as expected; the clean tree passes and each violation fails at its intended step.

## Gate-audit correction (2026-12-13)

The gate audit showed four forbidden loads that `npm run verify` accepted in oracle files: `vi.importActual()`, `import.meta.glob()`, `module.require()` and `globalThis.process.getBuiltinModule()`. Each was added as a failing regression case in both tooling test files, then closed in `eslint.config.js` and `scripts/lib/oracle-imports.ts`. Oracle files may not use those loader members, `import.meta.glob` or the global object. Tooling tests: 69/69.

**Limit:** this is static analysis. A loader reached through a computed name would evade it; review of oracle code (M1-T02) still has to check independence.

**Not implemented:** the task lists `dev` and `start` command contracts. Neither script exists, because there is no application to run; the README marks them as planned. Deferring them needs the owner's acceptance.

