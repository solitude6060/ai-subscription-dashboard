# Cursor And Grok Build Merger Fix Log

Review: `docs/reviews/2026-12-02-grok-build-merger-review.md`. Plan: `docs/plans/2026-12-02-grok-build-merger.md`.

## Round 1 Repairs

Repair commits `e8435869` (tests) and `647803a0` (fixes), on top of the reviewed head `ab244afc` and the review record `d4654301`. Implemented by Cursor `grok-4.7-xhigh-fast`; the orchestrator re-ran the checks. Red run: 7 assertion failures. Green: `bun run build` ok, Vitest 1444 passed, `bun run test:webui` 762 passed, `git diff --check` clean. Logs: `../openusage_webui-artifacts/2026-12-02-grok-build-merger/r1fix-verify/`.

| ID | Repro (test) | Fix | Files |
| --- | --- | --- | --- |
| R1-1 | None: `src-tauri` does not build on Linux. | `WHITELISTED_ENV_VARS` gains `GROK_HOME`, `OPENUSAGE_GROK_AUTH_ENTRY`, `OPENUSAGE_CURSOR_GROK_HOME`, `OPENUSAGE_CURSOR_CLI_CONFIG_DIR`, `XDG_CONFIG_HOME` (22 to 27 entries); the whitelist test lists them. | `src-tauri/src/plugin_engine/host_api.rs` |
| R1-2 | `apps/server/test/api.test.ts`: a Cursor account whose home is a symbolic link to an existing Cursor home was accepted (HTTP 201). | Create and update compare `realpathSync` results for `cursor`, falling back to the normalised string; other providers keep the string comparison. | `apps/server/src/provider-accounts.ts` |
| R1-3 | `apps/server/test/shared-pool-refresh.test.ts`: a disabled Cursor provider's matching snapshot replaced the Grok Weekly line. | `sharedPoolRecords` passes only Cursor snapshots whose provider status is enabled; used by `runProviderRefresh` and by the `cli-status --refresh` loop (removed from `cli-status` in R2-1). | `apps/server/src/shared-pool-refresh.ts` (new), `apps/server/src/index.ts`, `apps/server/src/cli-status.ts` |
| R1-4 | `plugins/cursor/plugin.test.js`: GetPlanInfo HTTP 500 with a 7-day cycle produced `Total usage`. | A null plan body with a usage cycle above 0 and at most 8 days classifies as unified; a monthly cycle stays legacy. | `plugins/cursor/plugin.js` |
| R1-5 | `plugins/cursor/plugin.test.js`: `spentThisMonthCents: "350"` showed $0 spent. | Spend prefers the prepaid response's `spentThisMonthCents` (number or numeric string), then `individualUsed`, then 0; the prepaid response is fetched once. | `plugins/cursor/plugin.js` |
| R1-6 | `plugins/grok/plugin.test.js`, `plugins/cursor/plugin.test.js`: an entry with a `cursor::` key and an xAI issuer was used by Grok, and the reverse by Cursor. | Each plugin rejects an entry carrying the other vendor's key prefix or issuer. | `plugins/grok/plugin.js`, `plugins/cursor/plugin.js` |
| R1-7 | `packages/providers/test/account-detect.test.ts`: an issuer-only Cursor entry did not map to `OPENUSAGE_CURSOR_GROK_HOME`. | `cursorHomeEnvName` uses the plugin's rule. | `packages/providers/src/account-detect.ts` |
| R1-8 | Documentation only. | `GROK_HOME` selects `auth.json`; a missing `creditUsagePercent` is 0% unless the answer is unified; Cursor Settings homes may be a desktop root, a legacy CLI root or a Grok Build 2.x home. | `README_WEBUI.md`, `README_WEBUI.zh-TW.md`, `docs/providers/grok.md`, `docs/providers/cursor.md`, `docs/USER_GUIDE_WEBUI.zh-TW.md` |

Deferred (LOW, recorded in `tracker.md`): R1-9 silent switch between Cursor sign-ins of different accounts in the default chain; R1-10 no account check beyond the millisecond window in the shared-pool match; R1-11 tokens spent through Grok are not counted in the implied allowance of `cursor:weekly-pool`. A Cursor-only refresh that changes the plan to or from unified updates the Grok card at its next refresh (part of R1-3, LOW).

Orchestrator change before round 1 (commit `afc9b85f`): the phase 3 worker had removed the 0% default for a missing `creditUsagePercent` on every Grok account; it was restored for non-unified answers, because proto3 omits zero values, and the SuperGrok Heavy test was restored.

## Round 2 Repairs

Commits `f42d9878` (tests) and `c185337b` (fixes), by the orchestrator. Red: R2-5 `/api/usage` not requested; R2-6 HTTP 400. Green: `bun run build` ok, Vitest 1445 passed, `bun run test:webui` 763 passed, `git diff --check` clean. Logs: `../openusage_webui-artifacts/2026-12-02-grok-build-merger/r2fix/`.

| ID | Repro (test) | Fix | Files |
| --- | --- | --- | --- |
| R2-1, R2-2 | None (the offline loop calls real providers; see the round 1 R1-3 note). | The offline refresh stores the plugin output unchanged; the shared-pool match stays in the server refresh. | `apps/server/src/cli-status.ts` |
| R2-3 | Documentation only. | Short-cycle rule, spend order, enabled-Cursor condition and the offline-path note. | `docs/providers/cursor.md`, `docs/providers/grok.md` |
| R2-5 | `plugins/cursor/plugin.test.js`: failed GetPlanInfo, 7-day cycle, no `totalPercentUsed` did not request `/api/usage`. | The short-cycle switch moved below `hasTotalUsagePercent` and requires it. | `plugins/cursor/plugin.js` |
| R2-6 | `apps/server/test/api.test.ts`: renaming a pre-existing symlinked duplicate returned 400. | Duplicate check on edit only when `homePath` changes. | `apps/server/src/provider-accounts.ts` |
