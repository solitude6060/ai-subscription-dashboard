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

- A snapshot with at most three lines shows every line directly.
- Otherwise these lines are shown directly: text lines labeled `Today` or `Included Spend`, badge
  lines labeled `Status` or `Account`, and progress lines with a listed label. All other lines go
  behind Show Details.

The panel already shows every progress line as a quota (with pinning), so the rule applies to text
and badge lines only.

## Change

- `UsageDetail`: `value` becomes optional; new `expiresAt` (`Date?`) and `tone` (`String?`).
- Decoder: details come from text lines (non-empty label, non-empty string value, as before) and
  badge lines (non-empty label; `text` when it is a non-empty string; `expiresAt` when it is a valid
  timestamp; `tone`). Snapshot order is kept. A snapshot whose `lines` array has at most three
  entries puts every detail in `UsageAccount.details`; otherwise the labels listed above go to
  `details` and the rest to the new `UsageAccount.moreDetails`. The quota-less and first-three
  restrictions are removed.
- `UsageAccount.hasReading`: true when the account has a quota, a detail or a further detail. Used
  by the automatic visibility default (`DashboardStore`), the settings list order and the "No quota
  reported" text.
- Settings subtitle: the value count includes further details.
- `QuotaFormatter.expiryCountdown`: `in 11d 2h` before the expiry, `Expired` after it.
- `AccountCardView`: rows for `details` after the quotas, then a `Details (N)` disclosure for
  `moreDetails`. An expiry row shows the countdown, red for tone `urgent`, orange for `soon`, and
  secondary otherwise; hovering shows the exact time. A badge without text or valid expiry shows
  its label only, as on the web card.

Unchanged: progress lines, pinning, the menu bar title, the near-limit count, staleness, and the
`--probe-*` output. Chart lines stay ignored.

## Tests

- Decoder: an account with quotas and more than three lines splits `Today` from the other text and
  badge lines; charts are ignored; badge text, expiry and tone are decoded.
- Decoder: a snapshot with three lines keeps all of them in `details` (Colab).
- Decoder: the existing quota-less fixture with eight lines follows the web rule.
- Visibility: an account with only further details is visible by default.
- Formatter: expiry countdown before and after the expiry.

## Documents to update

- `docs/macos-menu-bar.md`: "Read The Menu" and "Choose Which Providers Appear".

## Screenshots

`AGENTS.md` requires before and after screenshots for a visual change. Before: the installed build
of `main` (`~/Applications/aisubdash-textlines-r3`). After: a build of this branch.
