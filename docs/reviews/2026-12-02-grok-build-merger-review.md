# Cursor And Grok Build Merger Review

Plan: `docs/plans/2026-12-02-grok-build-merger.md`. Fix log: `docs/fix-logs/2026-12-02-grok-build-merger-fix-log.md`.
Raw lane outputs, prompts and commands: `../openusage_webui-artifacts/2026-12-02-grok-build-merger/review/`.

## Round 1

Target: base `8ed02fa4` (main), head `ab244afc`.

| Lane | Reviewer | Verdict |
| --- | --- | --- |
| 1 | Grok Build `grok-4.7`, effort xhigh | APPROVE (3 LOW) |
| 2 | Claude Code `claude-opus-5-5`, effort high, advisor `claude-opus-5-5`; substitute for AGY `gemini-4-neon-high`, whose quota was recorded as exhausted until about 2026-12-03 17:50 (unused-family substitution; the orchestrator is also Claude Code Opus 5.5, in a separate context) | APPROVE (8 LOW) |
| 3 | Codex `gpt-6.2-sol`, effort high, on `~/.codex-family`; the first attempt on `~/.codex` stopped at its usage limit ("try again at Dec 6th, 2026 2:31 AM"), archived as `attempt1-codex-home-*` | REQUEST_CHANGES (5 MEDIUM, 2 LOW) |

Triage rule (owner, 2026-11-26): a finding blocks only with a trigger reachable on this deployment or on a documented supported setup and a real impact. The deployment has a legacy Cursor plan and a separate, non-unified xAI account, so every unified-plan finding is unreachable here; those findings are judged against the documented unified support.

| ID | Finding | Lanes | Verified evidence | Severity after triage | Disposition |
| --- | --- | --- | --- | --- | --- |
| R1-1 | The Tauri host passes only whitelisted env vars to plugins; `GROK_HOME`, `OPENUSAGE_GROK_AUTH_ENTRY`, `OPENUSAGE_CURSOR_GROK_HOME`, `OPENUSAGE_CURSOR_CLI_CONFIG_DIR` and `XDG_CONFIG_HOME` are missing, so a desktop user who sets them reads the default home. | 3 (#1) | `src-tauri/src/plugin_engine/host_api.rs:16-39` lists `OPENUSAGE_CURSOR_CONFIG_DIR` but none of the new names; `inject_env` returns `None` for others (`:822`). | MEDIUM | Fix: add the five names. `src-tauri` does not build on Linux (AGENTS.md), so this change is checked by review only. |
| R1-2 | A Cursor account added or edited in Settings is compared by path string only, so a symbolic link to an existing desktop root becomes a second account reading the same `state.vscdb`. | 3 (#2) | `apps/server/src/provider-accounts.ts:121`, `:176` compare `normalizeHomePath`; detection dedupes by `realpathSync`. The requirement (item 3) asks to never follow such a link as a separate account. | MEDIUM | Fix: compare real paths on add and edit for `cursor`. |
| R1-3 | The shared-pool match uses Cursor snapshots of disabled or removed providers, and `cli-status --refresh` (server down) stores Grok without the match. | 1, 2, 3 (#3) | `apps/server/src/index.ts` filters `listLatestUsageSnapshots()` by base id only; `apps/server/src/cli-status.ts:147-148` calls `provider.refresh()` then stores. | MEDIUM (unified only) | Fix: pass only enabled Cursor providers; apply the same call in `cli-status`. A Cursor-only refresh that changes the plan still waits for the next Grok refresh: LOW, recorded. |
| R1-4 | When `GetPlanInfo` fails for a unified account, the classification falls to legacy and the 7-day reading is stored under `cursor:total-usage`, mixing weekly and monthly cycles in Allowance. | 3 (#4) | `classifyCursorPlan` returns `legacy` when both fields are absent, which is also the result for a failed plan request (`planBody` null). | MEDIUM (unified only) | Fix: when the plan request fails and the usage billing cycle is at most 8 days, classify as unified. |
| R1-5 | Unified Additional Usage reads spend only from `spendLimitUsage.individualUsed`; the third-party source measured the month's spend in `GetUserPrepaidBilling.spentThisMonthCents`. | 3 (#5) | `appendAdditionalUsage` starts at 0 and reads `individualUsed` only; opscope `cursor.rs:729-762` reads `spentThisMonthCents` first. | MEDIUM (unified only) | Fix: prefer `spentThisMonthCents`, then `individualUsed`. |
| R1-6 | An auth entry whose key prefix and `oidc_issuer` name different vendors is accepted by both plugins. | 3 (#6) | `isCursorGrokEntry` and `isXaiEntry` accept either marker. Measured entries have consistent markers. | LOW | Fix: reject an entry whose markers conflict. |
| R1-7 | Account detection recognises a Grok home by the `cursor::` prefix only; the plugin also accepts `oidc_issuer` `https://cursor.com`. | 2 | `cursorHomeEnvName` in `account-detect.ts`. | LOW | Fix: same test in both places. |
| R1-8 | `README_WEBUI.md:221` and `README_WEBUI.zh-TW.md:243` say `GROK_HOME` does not affect `auth.json`; `docs/providers/grok.md:70`, `:111` say a missing `creditUsagePercent` always omits Weekly; the zh-TW guide describes Cursor Settings accounts as desktop roots only. | 1, 2, 3 (#7) | Code: `grokAuthHome` honours `GROK_HOME`; a non-unified missing value is 0%. | LOW | Fix the four documents. |
| R1-9 | The default chain can switch from the legacy CLI token to a Grok-home token of a different Cursor account without saying so. | 2 | The smoke run produced identical lines from both sources on this host. | LOW | Deferred: record in the tracker. |
| R1-10 | The shared-pool match has no account check beyond the millisecond window. | 2 | Plan rule. | LOW | Deferred until a unified account can be measured. |
| R1-11 | Tokens spent through Grok do not feed the implied allowance of `cursor:weekly-pool`. | 2 | `quota-view.ts:56`, `allowance-cycles.ts:126` match tokens by provider id. | LOW | Deferred: outside the plan's count-once requirement. |

Checked and passing in all lanes: no Cursor token reaches an xAI host and no xAI token reaches a Cursor host; the Cursor plugin never refreshes or writes a Grok-home file; pinned Cursor homes read only their source; the measured legacy Cursor and non-unified Grok shapes keep today's lines and window keys; the shared-pool replacement feeds both the stored snapshot and the quota observations, so Allowance counts the pool once.

## Round 2

Target: remediation diff `d4654301..647803a0`. Same lanes: Grok Build xhigh; Claude Code Opus 5.5 high as the AGY substitute; Codex Sol high on `~/.codex-family` (`~/.codex` at its usage limit until 2026-12-06 02:31).

| Lane | Verdict |
| --- | --- |
| 1 Grok | APPROVE, no findings |
| 2 Opus | APPROVE (5 LOW) |
| 3 Codex | REQUEST_CHANGES (2 MEDIUM, 1 LOW) |

| ID | Finding | Lanes | Verified evidence | Severity after triage | Disposition |
| --- | --- | --- | --- | --- | --- |
| R2-1 | The offline `cli-status --refresh` stores the shared-pool text but records no quota observations, so a stale Grok `weekly` window stays present in Allowance. | 3 (#1) | `cli-status.ts` calls `upsertUsageRecords` only; `recordQuotaFromRefresh` runs only in `runProviderRefresh`. | MEDIUM (unified, server stopped) | Fix: remove the shared-pool call from the offline path (introduced by R1-3). The offline path then stores the plugin output as it did before this branch: a transient double display until the next server refresh, LOW. |
| R2-2 | The offline CLI builds providers without Settings accounts, so the match can use the default `cursor` snapshot while the WebUI shows another Cursor account. | 3 (#2) | `cli-status.ts` calls `getProviders()` without accounts. | MEDIUM (unified, server stopped) | Same fix as R2-1. |
| R2-3 | `docs/providers/cursor.md` lacks the short-cycle rule and the spend order; `docs/providers/grok.md` lacks the enabled-Cursor condition. | 2 (#1, #2), 3 (#3) | Read against the code. | LOW | Fix. |
| R2-4 | A prepaid answer without `spentThisMonthCents` falls back to `individualUsed`; proto3 may mean $0. | 2 (#3) | opscope `cursor.rs:728-762` falls back to the spend-limit block when the prepaid field is absent and notes both sources omit a zero, so they agree. | LOW | No change: the code matches the source. |
| R2-5 | The R1-4 switch to unified skips the REST request-based fallbacks when `totalPercentUsed` is missing. | 2 (#4) | The switch ran before `hasTotalUsagePercent` was known. | LOW | Fix: switch only when `totalPercentUsed` is present. |
| R2-6 | Renaming an existing symlinked Cursor duplicate fails after R1-2. | 2 (#5) | `updateProviderAccount` checked duplicates on every edit. | LOW | Fix: check only when the home path changes. |

## Round 3

Target: remediation diff `c1878422..c185337b`. Same lanes and routes as round 2.

| Lane | Verdict |
| --- | --- |
| 1 Grok | APPROVE, no findings |
| 2 Opus | APPROVE (4 LOW) |
| 3 Codex | REQUEST_CHANGES (2 MEDIUM) |

| ID | Finding | Lanes | Verified evidence | Severity after triage | Disposition |
| --- | --- | --- | --- | --- | --- |
| R3-1 | Two Cursor accounts saved before R1-2 that reach the same `state.vscdb` through a symbolic link can both be enabled again from Settings, so usage events are stored twice under two account ids. | 3 (#1), 2 (#3) | `updateProviderAccount` checks duplicates only when the home path changes (R2-6). `main` (`8ed02fa4`) has the same behaviour: it compared path strings only, so such rows were accepted and could be toggled. Creating a new symbolic-link duplicate stays blocked (R1-2). This deployment has no Cursor account rows. | LOW (behaviour of `main`; no trigger here) | Recorded in the tracker. |
| R3-2 | On a new database, an offline `cli-status --refresh` of a unified account followed by the first server start lets the one-time quota backfill record the shared pool twice. | 3 (#2) | `backfillQuotaObservations` reads stored snapshots once, guarded by `quota_backfill_v2`; the offline path stores plugin output unchanged (R2-1). This deployment's backfill flag is already set, and its accounts are not unified. | LOW (unified, new database, offline first run) | Recorded in the tracker. |
| R3-3 | `docs/providers/cursor.md:44` implied the request-based fallbacks run for a failed plan request with a monthly cycle even when `totalPercentUsed` is present. | 2 (#1) | Each fallback requires `!hasTotalUsagePercent`. | LOW | Fixed wording. |
| R3-4 | The fix log's R1-3 row still listed `cli-status` as a caller of `sharedPoolRecords`. | 2 (#2) | Removed in R2-1. | LOW | Fixed. |
| R3-5 | Offline double display on a unified account until the next server refresh. | 2 (#4) | Already recorded under R2-1. | LOW | No change. |

Gate: zero unresolved CRITICAL, HIGH or MEDIUM findings after triage; the code reviewed in round 3 is the final code of the branch (later commits change documents only).
