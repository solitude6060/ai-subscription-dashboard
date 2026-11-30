# Quota Pace Forecast Fix Log (PR #79)

Review: `docs/reviews/2026-12-01-quota-pace-forecast-review.md`. Implementer of both the feature and the repairs: Cursor `grok-4.7-xhigh-fast` (owner preference); the orchestrator verified each step and made the commits.

## Round 1 repairs

| ID | Repro | Fix | Tests added | Files |
| --- | --- | --- | --- | --- |
| R1-1 | A 5-hour reading of 48% at minute 130 shows `Runs Out In 2h 20m · Before Reset`; the same reading rendered 15 minutes later showed `99% Used At Reset`, because the pace used the live clock. | `progressPaceLabel` takes `observedAt` and runs upstream `calculatePaceStatus` at the reading time; the run-out time counts down from the reading; once it has passed the line reads `At This Pace: Limit Reached By Now · Refresh For New Value`. The dashboard passes the snapshot `startedAt` (else the last successful refresh) to each `UsageLine`. The reset label keeps the live clock. | `format.test.ts` (later clock keeps status and percent; countdown shrinks by the reading's age; passed run-out; missing reading time), `usage-line.vitest.tsx` (reading time passed through), `dashboard-page.test.ts` (`paceObservedAt`) | `apps/web/src/lib/format.ts`, `apps/web/src/components/usage-line.tsx`, `apps/web/src/pages/dashboard-page.tsx` |
| R1-2 | Copilot's live reading has `resetsAt` `2026-12-01T00:00:00Z` (calendar month) with a fixed 30-day period, so a 31-day month starts the window one day late and over-warns early in the cycle. | `plugins/copilot/plugin.js` computes the window as the previous calendar month ending at the reset, clamping the day (Mar 31 to Feb 28/29); invalid dates keep 30 days. | `plugins/copilot/plugin.test.js`: Jan 1 (31 days), Mar 1 non-leap (28) and leap (29), Mar 31 clamp, invalid date | `plugins/copilot/plugin.js`, `docs/providers/copilot.md` |
| R1-6 | The "behind without run-out time" case relied on `100.00000000000001`. | Replaced by an exact 100% on-track boundary; the branch is marked a defensive fallback in code and plan. | `format.test.ts` | `apps/web/src/lib/format.ts` (comment) |
| R1-7 | README implied the line always shows; zh-TW "顯示剩餘時間" ambiguous; plan provider list incomplete. | Wording and plan updated; deferred Amp, OpenCode Go and Z.ai window shapes listed as known limits. | — | `README_WEBUI.md`, `README_WEBUI.zh-TW.md`, `docs/USER_GUIDE_WEBUI.zh-TW.md`, `docs/plans/2026-12-01-quota-pace-forecast.md` |

Deferred (LOW under the owner's rule, providers not enabled on this deployment): R1-3 Amp refill time used as a reset, R1-4 OpenCode Go locally derived session reset, R1-5 Z.ai fixed 30-day month.

Request and response handling did not change, so the `host_api.rs` redaction lists were not touched.

## Verification

- Red: with the pre-repair production files from `49f5a928` and the new tests (`d4bad066`), Bun reported 4 failures plus the missing `paceObservedAt` export, Vitest 7 failures of 41.
- Green at `e4686f25`: Vitest 1411 passed; `bun run test:webui` 742 passed, 0 failed; `bun run build:webui` ok; `git diff --check` clean.
- Logs: `../openusage_webui-artifacts/2026-12-01-quota-pace/r1-verify/`, worker logs in the worktree's `ext-worker.local/r1/`.

## Round 2 repair

| ID | Repro | Fix | Tests added | Files |
| --- | --- | --- | --- | --- |
| R2-1 | Live MiniMax reading (42% of a 5-hour window, 1 h 47 m in) showed no pace line; with only the window length forwarded, `startedAt` (window start) as the reading time would give zero elapsed time and still hide it. | `linesFromRaw` keeps `periodDurationMs` from `raw.quota`; `paceObservedAt(status)` returns the last successful refresh for every card. | `dashboard-page.test.ts` (reading time is the last successful refresh; legacy status without a success time; no status; the function no longer takes a record, so the window-start case is covered by its signature, not by a record-level test), `format.test.ts` (`linesFromRaw` keeps the window) | `apps/web/src/lib/format.ts`, `apps/web/src/pages/dashboard-page.tsx`, plan |

Red: 3 failures before the fix (`../openusage_webui-artifacts/2026-12-01-quota-pace/r2-fix/red.log`); green 56 of 56 in the two files.
