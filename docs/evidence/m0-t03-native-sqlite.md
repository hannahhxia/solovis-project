# M0-T03 — Native SQLite compatibility

- **Date:** 2026-12-13
- **Probe:** [`scripts/probes/sqlite-compat.ts`](../../scripts/probes/sqlite-compat.ts) (`node scripts/probes/sqlite-compat.ts`, exit 0 = pass). It uses a real temporary database file in the OS temp directory and two independent connections, and removes the directory afterwards.
- **Run by:** implementing agent. These are the implementer's own checks; owner approval is pending.

## Environment matrix

| Environment | Install | Native load | Feature probe | Status |
|---|---|---|---|---|
| E1 macOS 14.4.1 arm64, Node 26.15.0 | clean `npm ci` (M0-T02); better-sqlite3 13.2.0 loads its bundled `prebuilds/darwin-arm64.node`, no compilation | PASS | 30/30 PASS, exit 0 (original run); 33/33 PASS after the review correction below | **Verified locally** (implementer check) |
| E2 Linux x64 (GitHub Actions `ubuntu`) | — | — | — | **Unavailable: pending private hosting and CI.** No Docker or Linux host on E1. The probe runs in `npm run verify` (M0-T04), so the first CI run on the hosted repository will execute it on Linux x64. better-sqlite3 13.2.0 ships `prebuilds/linux-x64.node`, but whether it loads is **not yet observed**. |

## Engine version and safety

| Item | Value | Source |
|---|---|---|
| Embedded SQLite | **3.54.1** (`sqlite_source_id` `2026-10-16 14:45:20 555e07ef…e6ca76`) | probe |
| WAL-reset corruption bug | Fixed in 3.51.3 and later (backports 3.44.6 and 3.50.7); **3.54.1 includes the fix** | https://sqlite.org/wal.html §11, checked 2026-12-13 |
| Known CVEs | The latest entries on the SQLite CVE page are fixed in 3.54.0, and 3.54.1 adds a 32-bit-only heap overflow fix. No listed CVE affects 3.54.1. Several fixed CVEs concern FTS3/FTS5, R-Tree and session extensions, which this build compiles in but the design never uses; the application only runs its own parameterized SQL. | https://sqlite.org/cves.html and https://sqlite.org/changes.html, checked 2026-12-13 |
| Newer upstream | SQLite 3.55.0 (2026-12-07) adds DoS hardening (`SQLITE_LIMIT_CTES`) and CLI features. It is not in better-sqlite3 13.2.0 and lists no CVE fix. Revisit at the M8-T01 dependency review. | changes.html |
| Minimum accepted version | **3.54.1**. The probe checks it. The startup check that M1-T04/M3-T04 implement (O18: unsafe engine means exit before listening) must enforce the same minimum from `apps/api/src/persistence`; the probe runs on import, so it is not a module to import from (review finding F6, deferred to M1-T04) | routine decision |
| Build options of note | `DQS=0`, `THREADSAFE=2`, `DEFAULT_FOREIGN_KEYS`, `DEFAULT_RECURSIVE_TRIGGERS`, `DEFAULT_SYNCHRONOUS=2`, `DEFAULT_WAL_SYNCHRONOUS=1`, `DEFAULT_WAL_AUTOCHECKPOINT=1000`. The design sets and checks every runtime setting explicitly rather than relying on these defaults. | probe |
| Defensive mode | Modifying `sqlite_schema` via `writable_schema` was blocked (`SQLITE_ERROR`) | probe (informational) |

## Feature results (E1)

| Required feature (design reference) | Result |
|---|---|
| Per-connection settings (D16/O15): `journal_mode=wal`, `synchronous=FULL (2)`, `foreign_keys=1`, `recursive_triggers=1`, `busy_timeout=25`, `wal_autocheckpoint=1000` | PASS (set and read back) |
| `fullfsync=0`, `checkpoint_fullfsync=0` recorded (O15 keeps fullfsync OFF; no power-loss claim) | PASS |
| STRICT tables (D13): TEXT into INTEGER rejected; fractional REAL into INTEGER rejected (`SQLITE_CONSTRAINT_DATATYPE`) | PASS |
| CHECK range: negative integer rejected | PASS |
| JSON functions (D13): CHECK with `json_valid` and `json_type` rejects invalid JSON, `false` and reals | PASS |
| Exact round trips of `9007199254740991` and `0` through INTEGER columns and `json_extract` of JSON text; enum text round trip | PASS |
| Foreign keys enforced (`SQLITE_CONSTRAINT_FOREIGNKEY`) | PASS |
| Append-only triggers (D5/D13): UPDATE and DELETE on history raise `SQLITE_CONSTRAINT_TRIGGER` | PASS |
| `recursive_triggers=ON`: `INSERT OR REPLACE` fires the delete trigger and is blocked | PASS |
| Control: with `recursive_triggers=OFF`, REPLACE gets around the delete trigger (`NO_ERROR`). This shows why the setting is mandatory on every connection. | INFO |
| `BEGIN IMMEDIATE` transaction rolls back on an injected failure, leaving no row and no open transaction | PASS |
| `BEGIN IMMEDIATE` transaction commits | PASS |
| WAL concurrent read: a second connection sees the last committed state while a write is open, then sees the write after commit | PASS |
| Lock contention: a second `BEGIN IMMEDIATE` gets `SQLITE_BUSY` after the busy timeout (waited 30.4 ms with `busy_timeout` 25 ms) | PASS |
| `wal_checkpoint(TRUNCATE)` returns `busy=0` and empties the WAL (107,152 bytes before, 0 after) | PASS |
| Connections close cleanly | PASS |

## Raw output (E1)

```
platform darwin/arm64  node v26.15.0
PASS  embedded SQLite >= 3.54.1 (WAL-reset fix >= 3.51.3)  3.54.1
PASS  threadsafe build
PASS  journal_mode = wal
PASS  synchronous = FULL (2)
PASS  foreign_keys = ON
PASS  recursive_triggers = ON
PASS  busy_timeout = 25
PASS  wal_autocheckpoint = 1000
PASS  fullfsync OFF (O15 initial setting, recorded)  fullfsync=0 checkpoint_fullfsync=0
PASS  STRICT rejects TEXT in INTEGER column
PASS  STRICT rejects fractional REAL in INTEGER column
PASS  CHECK rejects negative integer
PASS  JSON CHECK rejects invalid JSON text
PASS  JSON CHECK rejects JSON false
PASS  JSON CHECK rejects JSON real
PASS  INTEGER round trip 9007199254740991 exact
PASS  INTEGER round trip 0 exact
PASS  JSON text value round trip
PASS  foreign key enforced on insert
PASS  trigger blocks UPDATE of history
PASS  trigger blocks DELETE of history
PASS  recursive_triggers ON: REPLACE fires delete trigger and is blocked
INFO  control: recursive_triggers OFF lets REPLACE bypass the delete trigger  NO_ERROR
PASS  BEGIN IMMEDIATE transaction rolls back on failure
PASS  BEGIN IMMEDIATE transaction commits
PASS  WAL reader sees last committed state during an open write
PASS  second writer gets SQLITE_BUSY after busy_timeout  waited 30.4 ms (busy_timeout 25 ms)
PASS  WAL reader sees the write after commit
PASS  wal_checkpoint(TRUNCATE) succeeds and empties the WAL  wal bytes before=107152 after=0
PASS  connections closed cleanly
RESULT: SQLite compatibility probe passed
```

(INFO lines for the source ID, compile options and defensive mode are omitted above; their values are in the tables.)

## Conclusion

On macOS ARM64 the selected driver installs without compilation. Its embedded SQLite 3.54.1 includes the WAL-reset fix and every listed CVE fix, and it supports every engine feature the design relies on. Linux x64 remains **unverified** until CI runs on the private repository. No `node:sqlite` fallback reassessment is warranted.

## Review corrections (F6, 2026-12-13)

The independent M0 review found that some PASS lines claimed more than they tested. Corrections to `scripts/probes/sqlite-compat.ts`:

- **Busy timeout.** The old check asserted only the `SQLITE_BUSY` code and printed the wait. It is now two checks: the code, and a wait of at least `busy_timeout` and under 1 s.
- **PRAGMAs take effect.** Reading a setting back after setting it cannot show the PRAGMA works when the build default already has that value. Observed defaults on a fresh connection to the WAL database: `foreign_keys=1`, `recursive_triggers=0`, `synchronous=1`. An in-memory database gives `synchronous=2`. `DEFAULT_RECURSIVE_TRIGGERS` appears in `compile_options`, but its effective default is OFF.
  - The probe now toggles `foreign_keys` and `recursive_triggers` OFF then ON, and `synchronous` NORMAL then FULL, on a fresh connection, reading each back.
  - Because WAL defaults to NORMAL in this build, M1-T04 must set and verify `synchronous=FULL` on every connection (D16/O15).
- **`MIN_SAFE_SQLITE`.** It is no longer exported; see the table above.

Result after correction (E1): `node scripts/probes/sqlite-compat.ts` exit 0, **33/33 PASS**. The new lines:

```
INFO  build defaults on a fresh connection  foreign_keys=1 recursive_triggers=0 synchronous=1
PASS  foreign_keys PRAGMA takes effect (OFF then ON)
PASS  recursive_triggers PRAGMA takes effect (OFF then ON)
PASS  synchronous PRAGMA takes effect (NORMAL then FULL)
PASS  second writer gets SQLITE_BUSY
PASS  second writer waited at least busy_timeout (25 ms) and under 1 s  waited 34.8 ms
```
