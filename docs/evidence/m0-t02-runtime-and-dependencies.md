# M0-T02 — Runtime, workspace pins and compatibility notes

- **Date:** 2026-12-13
- **Environment:** E1, macOS 14.4.1 (23E224) arm64, Apple M1 Pro. Linux x64 is not yet tested; see M0-T03 and the pending CI (E2).
- **Run by:** implementing agent. These are the implementer's own checks; owner approval is pending.

## Runtime

| Item | Pin | Evidence |
|---|---|---|
| Node.js | `26.15.0` (`.nvmrc`); engines `>=26.15.0 <27` | Official index (`https://nodejs.org/dist/index.json`, checked 2026-12-13): v26.15.0, LTS "Lithium", released 2026-12-07, flagged as a security release, the newest 26.x release on that date. The `darwin-arm64` tarball's SHA-256 matched `SHASUMS256.txt` (`6de622de…be406`). Binary is `Mach-O 64-bit executable arm64`; `process.arch` = `arm64`; V8 14.6.202.34; OpenSSL 3.5.10; ABI 147. |
| npm | `11.21.3` (bundled with Node 26.15.0); engines `>=11.21.3 <12`; `packageManager` set | `npm --version` |
| `.npmrc` | `engine-strict=true`, `save-exact=true`, `fund=false` | Mechanical pinning: installs refuse unsupported runtimes, and new dependencies are saved as exact versions. |

The machine's default `node` (17.2.0, x86_64 under Rosetta) is not used. All commands run with the official arm64 26.15.0 build first on `PATH`.

## Workspace

ESM npm workspaces with one root lockfile (`package-lock.json`, lockfileVersion 3): `packages/shared` (`@solovis/shared`), `apps/api` (`@solovis/api`), `apps/web` (`@solovis/web`).

`@solovis/shared` exposes a `source` export condition that points at its TypeScript source. Typecheck, Vite and Vitest resolve the source directly. Production builds resolve `dist/`, so `npm run build` builds shared, then api, then web.

## Pinned dependencies (exact)

| Area | Packages |
|---|---|
| API runtime | fastify 5.12.9; @fastify/type-provider-typebox 6.3.1; typebox 1.4.9; ajv-formats 3.0.1 (provider peer); better-sqlite3 13.2.0; secure-json-parse 4.1.1 (same version Fastify uses; direct dependency because the M2-T03 mutation-body parser keeps its poisoning protection) |
| Shared | typebox 1.4.9 |
| Web | react 19.3.1; react-dom 19.3.1; react-router 8.5.4; vite 8.4.2; @vitejs/plugin-react 6.3.1; tailwindcss 4.3.5; @tailwindcss/vite 4.3.5 |
| Tooling | typescript 6.0.3; @types/node 26.6.12; eslint 10.17.0; @eslint/js 10.0.1; typescript-eslint 8.75.0; eslint-plugin-react-hooks 7.1.1; eslint-config-prettier 10.2.0; globals 17.15.0; prettier 3.10.2; vitest 5.1.2; @vitest/coverage-v8 5.1.2; fast-check 4.11.0 |
| Types | @types/better-sqlite3 9.6.0; @types/react 19.3.3; @types/react-dom 19.3.0 |

Playwright is deliberately not installed yet; browser setup belongs to M4-T01 (TASKS M0-T04 scope).

## Compatibility findings and routine decisions

1. **TypeScript 6.0.3, not 7.0.2.** TypeScript 7.0.2 is npm's `latest`, but typescript-eslint 8.75.0 (its latest) declares `typescript >=4.8.4 <6.1.0`. The design requires typed ESLint rules (O05), so the compiler is pinned to 6.0.3, the newest 6.0 patch. Revisit when typescript-eslint supports TypeScript 7.
2. **TypeBox 1.x is published as `typebox`.** The legacy `@sinclair/typebox` line stops at 0.34.x. @fastify/type-provider-typebox 6.3.1 peers `typebox ^1.1.14` and `ajv-formats ^3.0.1`, so both are pinned.
3. **better-sqlite3 13.2.0 ships N-API prebuilt binaries inside the npm tarball**: `prebuilds/darwin-arm64.node`, `linux-x64.node` and six others, with `"gypfile": false`. Nothing is compiled or downloaded at install time.
   - npm 11.21.3 blocks dependency install scripts by default and listed an implicit `node-gyp rebuild` for better-sqlite3 (it contains a `binding.gyp`) and for vite's optional `fsevents`.
   - Both were explicitly **denied** (`npm install-scripts deny`, recorded in `package.json` `allowScripts`), so installs are deterministic and run no third-party scripts.
   - The darwin-arm64 prebuild loads, and the embedded SQLite reports **3.54.1**. M0-T03 owns the full native and feature probe.
4. **Node 26 runs the TypeScript probes directly** through built-in type stripping. `erasableSyntaxOnly` is enabled so all source stays compatible with that mode.
5. **Fastify 5.12.9 bundles Ajv 8.20.0** through @fastify/ajv-compiler 4.0.9. The strict Ajv options (O03) are configured and verified in M2-T01/M2-T03.

## Checks actually run

| Check | Command | Result |
|---|---|---|
| Runtime versions | `node --version`, `npm --version`, `node -p process.arch` | v26.15.0, 11.21.3, arm64 |
| Typecheck all projects | `npx tsc -p` for packages/shared, apps/api, apps/web, apps/web/tsconfig.node.json and the root tsconfig | 5/5 exit 0 |
| Clean install | remove all `node_modules` and `dist`, then `npm ci --no-audit` | exit 0; 256 packages added; no install-script warnings |
| Build | `npm run build` | exit 0; shared and api emit to `dist/`; Vite emits `index.html`, CSS (Tailwind) and JS bundle |
| Built package resolution | `node --input-type=module -e "import * as s from '@solovis/shared'"` | exit 0 (resolves `dist/index.js`) |
| Source-aware parser | `node scripts/probes/json-source-parser.ts` | exit 0; 25/25 PASS (see below) |
| Stack smoke | `node scripts/probes/stack-smoke.ts` | exit 0; better-sqlite3 binding loads (SQLite 3.54.1); Fastify + TypeBox route over real loopback HTTP returns 200; invalid param returns 400 |
| Vulnerability advisories | `npm audit` | `found 0 vulnerabilities` (exit 0) |
| Registry signatures | `npm audit signatures` | 259 packages have verified registry signatures; 130 have verified attestations |

## Source-aware JSON parsing (D13 capability)

The reviver's third argument `context.source` gives the raw token text for primitives on Node 26.15.0 (V8 14.6). This works both through `JSON.parse` and through `secure-json-parse` 4.1.1, which passes the reviver straight to `JSON.parse`.

| Token | Ordinary parse result | `context.source` | Canonical safe integer? |
|---|---|---|---|
| `0` | 0 | `0` | yes |
| `100` | 100 | `100` | yes |
| `9007199254740991` | 9007199254740991 | `9007199254740991` | yes |
| `9007199254740991.4` | 9007199254740991 (silently rounded) | `9007199254740991.4` | **no** |
| `1e-400` | 0 (silently underflowed) | `1e-400` | **no** |
| `1.0` | 1 | `1.0` | no |
| `1E3` | 1000 | `1E3` | no |
| `-0` | -0 | `-0` | no |
| `-1` | -1 | `-1` | no |
| `9007199254740992` | 9007199254740992 | `9007199254740992` | no (unsafe) |
| `"5"` (string) | "5" | `"5"` (quotes retained, so distinguishable from a number) | n/a |

Prototype-poisoning protection was retained with a reviver supplied: `{"__proto__":…}` and `{"constructor":{"prototype":…}}` were both rejected (`protoAction`/`constructorAction: 'error'`), and `Object.prototype` was not polluted.

**Conclusion:** the D13 source-aware parsing capability is established on the pinned runtime. No regex over arbitrary JSON and no vetted replacement parser are needed. The production parser and its negative tests are M2-T03 scope.

## Not covered here

- Linux x64 install and native load: M0-T03, CI pending owner hosting.
- Full SQLite feature, safe-version and WAL-fix probe: M0-T03.
- Browser tooling (Playwright): M4-T01.

## Install-script policy (owner approved, 2026-12-13)

`.npmrc` now sets `strict-allow-scripts=true` (npm 11.21.3). Checked in a throwaway copy on E1:

| Case | Result |
|---|---|
| `npm ci` with both denials recorded | exit 0, 0 vulnerabilities; better-sqlite3 opens with SQLite 3.54.1 |
| `npm ci` with `allowScripts` removed | exit 1, `ESTRICTALLOWSCRIPTS`, naming `fsevents@2.3.3` |

In the second case npm 11.21.3 named only fsevents, not better-sqlite3. **Linux x64 is still unverified:** clean `npm ci` and the SQLite probe must run there (CI, after an authorized push).

