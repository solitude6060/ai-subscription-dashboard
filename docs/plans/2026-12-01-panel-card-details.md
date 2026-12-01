# macOS panel card details

Date: 2026-12-01. Branch: `feat/panel-card-details` (from `main` at `8b16b2e`).

## Goal

The macOS menu bar panel shows the text values of a web dashboard card with the same split as the
web card: values the web card shows directly appear on the panel card, and values behind the web
card's **Show Details** appear behind a **Details** disclosure on the panel card, collapsed by
default. Owner decision on 2026-12-01 (of three options: web split, a fixed list always shown, or
both). Charts are out of scope.

## Current behavior

`UsageContractDecoder` (`apps/macos/Sources/AisubdashCore/UsageModels.swift`) turns progress
lines into quotas and keeps text lines only for an account without quotas, at most three. Badge
lines are ignored.

On 2026-12-01 the owner's backend on `ma` returned these lines that the panel does not show
(saved response: `../openusage_webui-artifacts/2026-12-01-panel-details/`):

| Provider | Shown directly on the web card | Behind Show Details on the web card |
| --- | --- | --- |
| Codex (2 accounts) | `Today` | `Rate Limit Resets`, `Credits`, 2 `Reset Credit` badges with `expiresAt`, `Yesterday`, `Last 30 Days`, 6 per-model shares, 1 chart |
| Claude Code | `Today` | `Rate Limit Resets`, `Yesterday`, `Last 30 Days`, 5 per-model shares, 1 chart |
| Cursor | `Included Spend` | `Last 7 Days`, `Billing Cycle`, 10 per-model lines, 4 charts |
| Grok | none | `Pay as you go` badge, `Yesterday`, `Last 30 Days` |
| Antigravity | `Account` badge | none |

## Web rule

Source: `splitDashboardLines` in `apps/web/src/pages/dashboard-page.tsx`.

- A snapshot without `raw.lines` but with `raw.quota` (MiniMax) becomes a `Usage` progress line plus
  `Plan` and `Region` text lines (`linesFromRaw` in `apps/web/src/lib/format.ts`).
- The enabled accounts of one provider with such lines share a card (`groupProviderCards`); each
  account column drops its `Account` badge before the split and uses it as the column heading.
- A snapshot with at most three lines shows every line directly.
- Otherwise these lines are shown directly, matched on the exact label: text lines labeled `Today`
  or `Included Spend`, badge lines labeled `Status` or `Account`, and progress lines with a listed
  label. All other lines go behind Show Details. When no progress line is shown directly, the first
  one moves up.

The panel already shows every progress line as a quota (with pinning), so the rule applies to text
and badge lines only, and the progress fallback has no effect on the panel.

## Change

- `UsageDetail`: `value` becomes optional; new `expiresAt` (`Date?`), `tone` (`String?`) and
  `isBadge`.
- Decoder: details come from text lines (non-empty label, non-empty string value, as before) and
  badge lines (non-empty label; `text` when it is a non-empty string; `expiresAt` when it is a valid
  timestamp; `tone`). Snapshot order is kept. A snapshot whose `lines` array has at most three
  entries puts every detail in `UsageAccount.details`; otherwise the labels listed above go to
  `details` and the rest to the new `UsageAccount.moreDetails`. The quota-less and first-three
  restrictions are removed. A `raw.quota` snapshot gets `Plan` and `Region` details; for an account
  of a provider with two or more card accounts, `Account` badges are left out of the line count and
  stay in `details` (the web shows them as the column heading).
- `UsageAccount.valueCount` counts details that are not badges, and `hasReading` is true when the
  account has a quota or such a value. Plugins add a badge such as `Status: No usage data` when they
  have nothing to report, so a badge alone keeps the account hidden by default, as on `main`. Used
  by the automatic visibility default (`DashboardStore`), the settings list order and the settings
  subtitle. "No quota reported" shows when the card has no row at all.
- `QuotaFormatter.expiryCountdown`: `in 11d 2h` before the expiry, `Expired` after it.
- `AccountCardView`: rows for `details` after the quotas, then a `Details (N)` chevron button that
  shows `moreDetails`. `DisclosureGroup` does not expand in this panel style
  (`docs/fix-logs/2026-11-22-macos-menu-bar-fix-log.md`). An expiry row shows the countdown, red
  for tone `urgent`, orange for `soon`, primary for `week`, and secondary otherwise and once
  expired; hovering shows the exact time. A badge without text or valid expiry shows
  its label only, as on the web card.

Unchanged: progress lines, pinning, the menu bar title, the near-limit count, staleness, and the
`--probe-*` output. Chart lines stay ignored.

## Tests

- Decoder: an account with quotas and more than three lines splits `Today` from the other text and
  badge lines; charts are ignored; badge text, expiry and tone are decoded.
- Decoder: a snapshot with three lines keeps all of them in `details` (Colab).
- Decoder: the existing quota-less fixture with eight lines follows the web rule.
- Decoder: a `raw.quota` snapshot, accounts sharing a card, exact label matching, the raw line
  count and repeated labels (review round 1).
- Visibility: an account with only further details is visible by default; one with only a badge
  is not.
- Formatter: expiry countdown before and after the expiry.

## Documents to update

- `docs/macos-menu-bar.md`: "Read The Menu" and "Choose Which Providers Appear".

Review: `docs/reviews/2026-12-01-panel-card-details-review.md`; fix log:
`docs/fix-logs/2026-12-01-panel-card-details-fix-log.md`.

## Screenshots

`AGENTS.md` requires before and after screenshots for a visual change. The owner waived them for
this pull request on 2026-12-01 and checked the panel on their Mac instead (build
`~/Applications/aisubdash-carddetails-r4`; fix log, "Owner check").
