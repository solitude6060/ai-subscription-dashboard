# Triple review: macOS panel card details

Branch `feat/panel-card-details`. Plan: `docs/plans/2026-12-01-panel-card-details.md`. Fix log:
`docs/fix-logs/2026-12-01-panel-card-details-fix-log.md`.

Lanes (orchestrator: Claude Code `claude-opus-5-5`): 1 Grok Build `grok-4.7` xhigh; 2 AGY
`gemini-4-neon-high` high; 3 Codex `gpt-6.2-sol` high, read-only sandbox.

Lane 2 substitute: the AGY individual quota was exhausted on 2026-11-30 (`RESOURCE_EXHAUSTED (429)`,
reset in 67 h 34 min, recorded in `openusage_webui-artifacts/reviews/vitest-locale-triple-r1/`), so
the registry's unused-family substitute ran: Claude Code `claude-opus-5-5` high with `--advisor
claude-opus-5-5`, tools Read, Grep and Glob, the diff included in the prompt. The orchestrator is
the same model in a separate context.

## Round 1 — `main..f954933`

| Lane | Verdict |
| --- | --- |
| 1 Grok | REQUEST_CHANGES: 1 HIGH, 1 MEDIUM, 1 LOW |
| 2 Opus (substitute for Neon) | REQUEST_CHANGES: 2 MEDIUM, 3 LOW |
| 3 Sol | REQUEST_CHANGES: 4 MEDIUM, 4 LOW |

| ID | Lanes | Severity | Finding | Verified | Decision |
| --- | --- | --- | --- | --- | --- |
| P1 | Grok | HIGH | The Details disclosure is a `DisclosureGroup` in the `.window` menu bar panel. | Confirmed: `docs/fix-logs/2026-11-22-macos-menu-bar-fix-log.md` records that `DisclosureGroup` does not expand in this panel style on the owner's Mac and that a `Button` toggling `@State` does; `docs/plans/2026-11-22-macos-menu-bar-uiux.md` says not to reintroduce it. | Repair: a chevron `Button` toggles `@State`; the rows render when it is set. Owner check on the built app. |
| P2 | Grok, Opus, Sol | MEDIUM | A MiniMax snapshot (`raw.quota`, no `raw.lines`) shows `Plan` and `Region` on the web card and nothing on the panel. | Confirmed: `linesFromRaw` (`apps/web/src/lib/format.ts`) adds both text lines; the saved snapshot of 2026-12-01 has `region: "GLOBAL"`. | Repair: the decoder adds `Plan` and `Region` details for a `raw.quota` snapshot. |
| P3 | Opus | MEDIUM | Placeholder badges (`Status: No usage data` from the Claude, Codex, Factory and Kimi plugins; `Session: No usage data` from Z.ai) now make an idle account visible by default. | Confirmed: `hasReading` counts badge details; on `main` such an account was hidden. | Repair: badges do not count toward `hasReading` or the settings value count; the card still shows them. |
| P4 | Sol, Opus | MEDIUM / LOW | For a provider with several accounts the web removes `Account` badges before the split (`AccountColumn`); the panel counts them. | Confirmed in `dashboard-page.tsx`. No current snapshot is affected. | Repair: for a provider with two or more enabled accounts that have a snapshot with lines or a quota, the decoder drops `Account` badges before the split, as the web groups them. |
| P5 | Sol | MEDIUM | The decoder matches trimmed labels against the summary sets, and drops numeric text values the web renders. | Labels: confirmed. Numeric values: every text line in `plugins/*/plugin.js` (31 calls) and the native providers pass strings. | Repair the label match (exact label, as on the web). Numeric values: no change. |
| P6 | Sol | MEDIUM | The `week` expiry tone renders like `normal`; the web uses `--ink-secondary` for `week` and `--muted` for `normal`. | Confirmed in `panels.css`; the Codex plugin emits `week`. | Repair: `week` uses the primary color. |
| P7 | Sol | LOW | A date-only `expiresAt` is valid on the web and ignored on the panel. | The only badge expiry producer, the Codex plugin, emits `ctx.util.toIso`. | No change. |
| P8 | Sol | LOW | Whole-hour countdowns read `in 1h` on the panel and `in 1h 0m` on the web. | Confirmed. | No change: the panel uses one duration format for reset and expiry countdowns. |
| P9 | Grok, Sol, Opus | LOW | The tests do not pin the raw line count, `Included Spend`, `Account`, or repeated labels. | Confirmed. | Repair: fixtures for each. |
| P10 | Sol, Opus | LOW | The guide says a quota-free account shows every value directly; "Choose Which Providers Appear" and the plan are not updated. | Confirmed. | Repair. |

Transcripts: `openusage_webui-artifacts/reviews/panel-card-details-triple-r1/`.

## Round 2 — `main..604c724`

| Lane | Verdict |
| --- | --- |
| 1 Grok | APPROVE, no findings |
| 2 Opus (substitute for Neon) | REQUEST_CHANGES: 1 MEDIUM, 1 LOW |
| 3 Sol | No review: `You've hit your usage limit ... try again at 3:18 AM` (`codex.jsonl`). This Mac has no second Codex home (`~/.codex-family`), and the other two families are in use, so the lane reruns after the reset. |

| ID | Lanes | Severity | Finding | Verified | Decision |
| --- | --- | --- | --- | --- | --- |
| P11 | Opus | MEDIUM | The P4 repair removes the `Account` badge of accounts that share a card. The web removes it only for the split and shows its text as the column heading (`accountHeading`). | Confirmed in `dashboard-page.tsx` (`AccountColumn`, `accountHeading`); the panel header shows only the account name. | Repair: the badge is left out of the line count only and stays in `details`. |
| P12 | Opus | LOW | The grouping test does not isolate the enabled and has-lines conditions, and exact matching is tested for a text label only. | Confirmed. | Repair: a disabled sibling with lines, a sibling with an empty snapshot, and a badge label with a trailing space. |

The P3 row lists five plugins; `copilot` and `opencode-go` also send a `Status: No usage data`
badge. The P3 repair covers every badge.

Transcripts: `openusage_webui-artifacts/reviews/panel-card-details-triple-r2/`.

## Round 3 — `main..ddbf9fa`

| Lane | Verdict |
| --- | --- |
| 1 Grok | APPROVE, no findings |
| 2 Opus (substitute for Neon) | APPROVE, 2 LOW |
| 3 Sol | APPROVE, 4 LOW (reviewed `main..9ead95f`, which includes the P13 and P14 repairs) |

| ID | Lanes | Severity | Finding | Verified | Decision |
| --- | --- | --- | --- | --- | --- |
| P13 | Opus | LOW | No test covers the `raw.quota` branch of `hasCardLines`, which decides card grouping. | Confirmed by a mutation check: removing the branch left every test passing. | Repair: test fixture. |
| P14 | Opus | LOW | The fix log names the round 1 test and behavior in the P4 and P9 rows and gives no hashes for round 2. | Confirmed. | Repair. |
| P15 | Sol | LOW | A long `Account` badge value, such as an email, is limited to one line with no tooltip; the web column heading has `title={heading}`. | Confirmed: `DetailRowView` sets `.help` only on expiry rows. | Repair: tooltip with the full value. |
| P16 | Sol | LOW | No test covers a sibling whose snapshot has `raw.lines: []`; the web and the panel both count it toward the card group. | Confirmed: the fixture uses `raw: {}` only (`dashboardRecordsForProviders` checks `Array.isArray`). | Repair: test fixture. |
| P17 | Sol | LOW | The badge-only visibility tests put the badge in `details` only; a `valueCount` that stopped filtering badges in `moreDetails` would pass. | Confirmed. | Repair: test fixture. |
| P18 | Sol | LOW | The guide describes the expiry colors as live thresholds; the color comes from the tone stored in the latest snapshot, and only the countdown follows the clock. | Confirmed: `expiryTint` reads `detail.tone`; the web `resetCreditExpiryView` also uses the stored tone. | Repair: guide wording. The panel keeps the web behavior. |

Sol re-reviewed the remediation `9ead95f..3bdb6e4`: APPROVE, 2 LOW. This was the one remediation
re-review; the two repairs below follow without another round.

| ID | Lanes | Severity | Finding | Verified | Decision |
| --- | --- | --- | --- | --- | --- |
| P19 | Sol | LOW | The P17 fixture badge has no value, so a `valueCount` that counted badges with a value would still pass; the Grok `Pay as you go` badge carries text such as `Disabled`. | Confirmed (`plugins/grok/plugin.js:338-342`). | Repair: badge value in the fixture. |
| P20 | Sol | LOW | The P18 guide wording says "less than a day" where the Codex plugin assigns `urgent` at one day or less, and omits that the color turns muted at expiry. | Confirmed (`plugins/codex/plugin.js:400-405`, `expiryTint`, `resetCreditExpiryView`). | Repair: guide wording. |

Transcripts: `openusage_webui-artifacts/reviews/panel-card-details-triple-r3/` (`codex-remediation.jsonl` for the re-review).
