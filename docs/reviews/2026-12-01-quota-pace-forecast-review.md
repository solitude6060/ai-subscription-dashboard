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
