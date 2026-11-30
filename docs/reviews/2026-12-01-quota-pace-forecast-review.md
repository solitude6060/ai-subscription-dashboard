# Quota Pace Forecast Review (PR #79)

Plan: `docs/plans/2026-12-01-quota-pace-forecast.md`. Fix log: `docs/fix-logs/2026-12-01-quota-pace-forecast-fix-log.md`.
Raw lane outputs, prompts and launch scripts: `../openusage_webui-artifacts/2026-12-01-quota-pace/review/`.

## Round 1

Target: base `44364274` (main), head `5837328d`.

| Lane | Reviewer | Verdict |
| --- | --- | --- |
| 1 | Grok Build `grok-4.7`, effort xhigh | REQUEST_CHANGES |
| 2 | Claude Code `claude-opus-5-5`, effort high, advisor `claude-opus-5-5`; substitute for AGY `gemini-4-neon-high`, whose individual quota was exhausted on 2026-11-30 22:18 +08:00 until about 2026-12-03 17:50 (unused-family substitution; the orchestrator is also Claude Code Opus 5.5, in a separate context) | REQUEST_CHANGES |
| 3 | Codex `gpt-6.2-sol`, effort high, on `~/.codex-family` (the first attempt on `~/.codex` stopped at its usage limit) | REQUEST_CHANGES |

The diff file given to the lanes also contained docs PR #78, because the branch was cut before #78 merged. Lane 1 noted this and excluded those files. `origin/main` was merged into the branch (`88dde7ce`) before the repairs.

Triage rule (owner, 2026-11-26): a finding blocks only with a trigger reachable in real use on this deployment and a real impact. Enabled providers on the deployment (2026-12-01): MiniMax, Claude Code, Cursor, Grok, GitHub Copilot, two Codex accounts, Antigravity, Colab.

| ID | Finding | Lanes | Severity after triage | Disposition |
| --- | --- | --- | --- | --- |
| R1-1 | The pace is computed with the live clock while the usage reading only changes on refresh (every 20 minutes with a tab open; the page re-renders every minute). A red warning fades towards grey with no new data. | 2 (F1), 3 (#4) | MEDIUM | Fix: compute at the reading time, count the run-out time down from the reading, prompt for a refresh once it has passed. |
| R1-2 | Copilot sets `periodDurationMs` to 30 days while `resetsAt` is a calendar-month reset (live reading `2026-12-01T00:00:00Z`). 31-day months over-warn in the first days; February under-warns. | 2 (F2), 3 (#2) | MEDIUM | Fix in `plugins/copilot/plugin.js`: period from the previous calendar month. Lane 1 did not block on it (no independent evidence of the cycle length); the live reset date supplies that evidence. |
| R1-3 | Amp Free's `resetsAt` is the refill time with a fixed 24-hour period, so the forecast reflects the balance, not a pace. | 1 (HIGH), 2 (F3), 3 (#1) | LOW (Amp is not enabled on this deployment) | Deferred; recorded in the plan as a known limit. |
| R1-4 | OpenCode Go derives its 5-hour reset locally from the oldest usage. | 3 (#3) | LOW (not enabled) | Deferred; known limit. |
| R1-5 | Z.ai web searches use a fixed 30-day month. | 3 (#2) | LOW (not enabled) | Deferred; known limit. |
| R1-6 | The "behind without run-out time" test passes only through floating-point rounding. | 2 (F4), 3 (#5) | LOW | Fix: explicit boundary tests. |
| R1-7 | Plan provider list incomplete; README wording implies the line always shows; zh-TW "顯示剩餘時間" ambiguous. | 2 (F5, F6), 3 (#6) | LOW | Fix in the same repair. |

Checked and passing in all lanes: upstream fidelity of thresholds, the 5% rule, clamping and the run-out formula; the cross-tree import under `tsc`, Vite, Bun and Vitest; no other card change; tests pin the clock.

## Round 2

Target: remediation diff `49f5a928..09363187` (`88dde7ce` is a merge of main, not part of the change). Same lanes: Grok Build xhigh; Claude Code Opus 5.5 high as the AGY substitute (quota until about 2026-12-03 17:50); Codex Sol high on `~/.codex-family` (`~/.codex` at its usage limit until 03:18).

| Lane | Verdict |
| --- | --- |
| 1 Grok | APPROVE (one LOW) |
| 2 Opus | APPROVE (three LOW) |
| 3 Codex | REQUEST_CHANGES (one MEDIUM) |

| ID | Finding | Lanes | Severity after triage | Disposition |
| --- | --- | --- | --- | --- |
| R2-1 | MiniMax (enabled here) gets no pace line: `linesFromRaw` drops `periodDurationMs` from `raw.quota`, and the reading time took `startedAt`, which for the native MiniMax provider is the quota window start. Live reading 2026-11-30 16:47Z, 42% of a 15:00–20:00Z window, would run out about 19:16Z with no warning. | 3 (MEDIUM), 1 and 2 (LOW, latent) | MEDIUM | Fixed in `cde1e9ba` (tests) and `12ea9a01`: the reading time is the last successful refresh for every card; quota lines keep the window length. |
| R2-2 | Some tests sit exactly on a boundary (run-out equal to now, minute boundaries, exact 100%). | 2 | LOW | Deferred: deterministic, no real trigger. |
| R2-3 | No render test that the dashboard (account columns) passes the reading time to `UsageLine`. | 2 | LOW | Deferred: wiring verified by reading; `paceObservedAt` is unit-tested. |

Verified in round 2: R1-1 pace at the reading at all four `UsageLine` call sites; a failed refresh keeps the previous reading; R1-2 Copilot window equals the previous month's length for 48 first-of-month resets (lane 1) and leap/non-leap Februaries; R1-6 and R1-7 tests and docs.

## Round 3

Target: round-2 repair diff `09363187..ddef74f0`. Same lanes as round 2.

| Lane | Verdict |
| --- | --- |
| 1 Grok | APPROVE (recomputed the live MiniMax reading: `Runs Out In 2h 27m · Before Reset`; with the window start as reading time the line stays hidden, so both changes are needed) |
| 2 Opus | APPROVE (three LOW) |
| 3 Codex | REQUEST_CHANGES (one MEDIUM) |

| ID | Finding | Lanes | Severity after triage | Disposition |
| --- | --- | --- | --- | --- |
| R3-1 | Statuses and snapshots are loaded in two requests; another client's refresh completing between them (or a refresh that stores records and then fails) pairs a new reading with the previous success time, hiding or overstating the pace until the next load. | 3 (MEDIUM), 2 (L2, LOW) | LOW: needs two clients refreshing within the gap between two local GET requests; transient and corrected by the next load (at most 20 minutes) | Deferred; recorded in the plan's known limits with the follow-up (plugin snapshots use their own `startedAt`; MiniMax stores a reading time). |
| R3-2 | A status with `lastError` and no `lastSuccessAt` paces a stale plugin snapshot on the live clock. | 2 (L1) | LOW: the migration back-fills error-free rows; needs a provider that has never succeeded since the migration while an older snapshot is still inside its window | Deferred; same follow-up as R3-1. |
| R3-3 | The `paceObservedAt` test title claims a `startedAt` behaviour it cannot exercise; no MiniMax end-to-end test. | 2 (L3) | LOW | Fix-log wording corrected; test addition deferred. |

The live MiniMax record (2026-11-30 16:47Z) carries `raw.quota.periodDurationMs` 18,000,000, so R2-1 is effective on this deployment (lane 2 asked for this check).

Under the owner's triage rule no blocking finding remains after round 3.
