# Quota Pace Forecast On Dashboard Cards

Date: 2026-12-01. Owner request: warn when a quota is being used too fast, estimate when it
runs out, and mark it when that happens before the reset.

## Source

Upstream OpenUsage (Tauri frontend kept in this repository under `src/`) already has this
feature, added by upstream PR #212 (`e28f85cc`, "feat: show deficit percentage and runs-out
ETA below progress bars"):

- `src/lib/pace-status.ts`: `calculatePaceStatus(used, limit, resetsAtMs, periodDurationMs,
  nowMs)` returns `ahead` (projected usage at reset at most 80% of the limit), `on-track`
  (80–100%) or `behind` (over the limit) with `projectedUsage`, using the average rate since
  the window start. No forecast before 5% of the window has elapsed.
- `src/lib/pace-tooltip.ts`: the runs-out duration is `(limit - used) / rate`, shown only when
  it is shorter than the time left before the reset; otherwise the detail is the projected
  percent used at reset.

The WebUI (`apps/web`) never ported it. `docs/plugins/schema.md` already documents
`periodDurationMs` as the field that enables the pace indicator.

Reuse: `apps/web` imports `src/lib/pace-status.ts` directly (pure module, no imports; the web
app already imports `packages/` by relative path). `pace-tooltip.ts` depends on the Tauri
app's `@/` alias and settings types, so the WebUI ports only the runs-out duration and the
projected-percent detail, with a source comment. Thresholds (5%, 80%) and formulas stay as
upstream.

## Behaviour

For a `progress` line that has `resetsAt` and `periodDurationMs`, the card shows one pace line
under the reset label:

| Upstream status | Condition | Text | Tone |
| --- | --- | --- | --- |
| `behind` | runs-out duration shorter than the time to reset | `Runs Out In 1d 4h · Before Reset` | warning (red) |
| `behind` | otherwise | `At This Pace: 100% Used At Reset` | warning |
| `on-track` | | `At This Pace: 92% Used At Reset` | caution (amber) |
| `ahead` | projected usage above 0 | `At This Pace: 41% Used At Reset` | muted |

No pace line when: either field is missing, the line is at or over its limit, nothing is used
yet, less than 5% of the window has elapsed, or the reset is due. The percent is
`projectedUsage / limit`, clamped to 100, so it works for percent, dollar and count lines.
Copy uses title case, matching the existing card labels.

Lines with these fields today: Claude, Codex, Antigravity, Cursor, GitHub Copilot, Amp.

Out of scope (follow-ups): the macOS menu bar panel (Swift, separate decoder), the CLI status
view, a deficit figure, and a rate based on recent observations instead of the window
average (the window average is upstream's method and needs no history).

## Implementation

- `apps/web/src/lib/format.ts`: `progressPaceLabel({ used, limit, resetsAt, periodDurationMs,
  nowMs })` returning `{ text, tone } | null`, built on upstream `calculatePaceStatus`.
- `apps/web/src/components/usage-line.tsx`: render the label in a `usage-progress-pace` element
  with a tone class.
- `apps/web/src/styles/*.css`: tone colours from existing variables.
- Tests first: `apps/web/src/lib/format.test.ts` (each row of the table, each no-line case,
  dollars/count lines, the 5% boundary, runs-out equal to reset), and a render check that the
  card shows the warning line.

## Documentation To Update

- `README_WEBUI.md`, `README_WEBUI.zh-TW.md`: one sentence on the pace line.
- `docs/USER_GUIDE_WEBUI.zh-TW.md` §5.1 Dashboard: what the line means and when it is hidden.

## Verification

- `bun run test`, `bun run test:webui`, `bun run build:webui`.
- Before/after screenshots of a dashboard card from a synthetic database (no personal usage
  figures), as `AGENTS.md` requires for visual changes.
- Triple-review of the exact head. Lane 2 (AGY Gemini) has no quota until about
  2026-12-03 17:50; the registry's unused-family substitute is recorded.

## Exit Criteria

Tests and build pass, screenshots attached to the PR, three review approvals on the head, PR
merged. Deploying to the live service needs owner approval for the restart.
