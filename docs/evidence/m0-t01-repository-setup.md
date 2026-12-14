# M0-T01 — Repository setup checks

- **Date:** 2026-12-13
- **Environment:** E1 (see `docs/EVIDENCE.md`); git 2.34.1.
- **Run by:** implementing agent (Claude Code, Opus 5.5) acting under owner direction. These are the implementer's own checks; Verified status needs owner approval (TASKS §11).

## 1. Canonical documents are byte-identical to the reconciled sources

The seven reconciled documents were copied without modification from the owner's reconciled planning folder (`final/`, outside this repository). The earlier drafts and review files in that folder (`chat/`, `requirements/`, `design/`) were deliberately not committed: whether to share them stays the owner's choice (R3.7, TASKS F-09).

| File | SHA-256 (source = repository copy) |
|---|---|
| REQUIREMENTS.md | `ef8101d5dce303e96388da2fe19a60da39b34f97e61faa5f81b216abfff00e1c` |
| TECHNICAL_DESIGN.md | `be24905c709741788ee779cf51bb1107ed71fd0b3294bd030a06225ee2c0516d` |
| TASKS.md | `bd9a0664788675cd17e428a4b4ad78c507a5743b839e7a032334628d2e09c88c` |
| DECISIONS.md | `f3b03b005f11606cb26b088d0aeeadfbfe299505afc18455c9251c593a06baa0` |
| AGENTS.md | `4fe64a9cbc40055aee838c82be0719dacdd290d68a796b9969895119dacbe376` |
| AGENT_PROMPTS.md | `8833aee590741aad2e41b09da40475ce25f132d82b00c2fcdc1ad751a3804fbb` |
| AGENT_WORKFLOW.md | `e4b69b1482deb85aa41d43d69d8de824204b2e0f48157572f3fed8f1fe5999c2` |

Method: `shasum -a 256` of each source file compared with the repository copy; all seven identical. All sources use LF line endings, no byte-order mark, trailing newline.

## 2. README first line

```
$ head -n1 README.md | xxd
00000000: 7265 7173 206e 6f74 2072 6561 640a       reqs not read.
```

Exactly `reqs not read` followed by LF; no BOM (first bytes `726571`) and no trailing whitespace. M0-T04 adds the automated check to `npm run verify`.

## 3. Ignore rules

`git check-ignore` on representative paths:

- **Ignored (expected):** `var/demo.db`, `var/traces/run.jsonl`, `x.db`, `x.db-wal`, `x.db-shm`, `a.sqlite`, `.env`, `.env.local`, `node_modules/a`, `dist/a`, `coverage/a`, `.DS_Store`, `server.log`, `key.pem`, `playwright-report/i.html`.
- **Not ignored (expected):** `docs/EVIDENCE.md`, `docs/evidence/report.md`, `.env.example`, `README.md`, `AGENTS.md`, `CLAUDE.md`.

All 21 results matched expectations.

## 4. Instruction loading for the selected coding tool

The selected coding tool is Claude Code (desktop app, bundled CLI 2.1.345): one lead session plus subagents it delegates to. No other agent tool is selected. Claude Code loads `CLAUDE.md`, not `AGENTS.md`, so `CLAUDE.md` holds only an `@AGENTS.md` import.

| Check | Method | Actual result |
|---|---|---|
| Fresh headless session started in the repository root | Bundled CLI: `claude -p '<diagnostic prompt>' --disallowedTools Read Grep Glob Bash … --output-format json` | **Not run.** The CLI returned `Not logged in · Please run /login` (exit 1). The desktop app's login is not shared with the bundled CLI. |
| Subagent delegated from the current lead session | Agent tool, general-purpose subagent, no tools allowed; asked to quote the heading of section 4 and the handoff statuses from loaded instructions, or reply `NOT LOADED` | `NOT LOADED` (0 tool uses). The lead session was started outside this repository, so its subagents do not inherit the repository's `CLAUDE.md`. |
| Current lead session | — | Not auto-loaded (started outside the repository). The lead read `AGENTS.md` in full explicitly before any repository work. |

**Disposition: unresolved for automatic loading; mitigated by explicit startup instruction.** Until a session started inside the repository root demonstrates automatic loading, every delegated agent prompt begins with an explicit instruction to read `AGENTS.md` in full and confirm it (AGENT_PROMPTS.md: "Confirm the tool has loaded the root instructions"). The `CLAUDE.md` pointer remains the native mechanism for sessions opened in the repository; the owner can confirm it by opening a Claude Code session in the repository root and asking for the heading of `AGENTS.md` section 4 without tools.

## 5. Hosting

Private GitHub hosting with Actions is the owner's approved strategy (DECISIONS.md, 13 December 2026). The repository has **no remote**. Owner actions pending: create the private repository, enable Actions, add the remote or authorize the agent to add it, and authorize the first push. Agents do not create remotes, change visibility or grant access. The GitHub CLI is not installed on E1.

## 6. Review corrections (independent review, 2026-12-13)

- **F5 (Low, fixed): ignore gaps.**
  - Added `*.sqlite3-wal`, `*.sqlite3-shm`, `*.sqlite3-journal`, `*.pfx`, `id_rsa*`, `id_ecdsa*`, `id_ed25519*`, `credentials.json`, `.npmrc.local` and `.claude/settings.local.json`.
  - Re-checked with `git check-ignore --no-index` on 52 representative paths: 41 that must be ignored and 11 that must stay trackable, including `.env.example`, `.npmrc`, `.nvmrc` and `.claude/settings.json`. Result: **52/52 as expected**.
- **F7 (Low, fixed): actual time.** Recorded in `docs/EVIDENCE.md` under "Actual time".
- **F9 (Info, owner decision): commit author identity.** Commits so far use the owner's own git identity, including their personal email. Whether to switch to a GitHub noreply address before the first push is the owner's choice. History is not rewritten without that decision.

