# Fix log: macOS panel card details

Review: `docs/reviews/2026-12-01-panel-card-details-review.md`. Plan:
`docs/plans/2026-12-01-panel-card-details.md`. Branch `feat/panel-card-details`.

## Round 1 repairs

Red commit `2743b71` (69 tests, 15 assertion failures in 4 tests); repair commit `437c6e3`
(69 tests pass). App build for the owner check: `~/Applications/aisubdash-carddetails-r2`.

| ID | Reproduction | Repair | Tests | Files |
| --- | --- | --- | --- | --- |
| P1 | `DisclosureGroup(isExpanded:)` in the `.window` panel; on the owner's Mac this control does not expand (`docs/fix-logs/2026-11-22-macos-menu-bar-fix-log.md`). | A `Button` with a chevron toggles `@State showsMoreDetails`; the rows render when it is set. Accessibility value "Expanded" or "Collapsed". | None: XCTest has no menu bar panel. Owner check on the r2 build. | `AccountCardView.swift` |
| P2 | Snapshot `{ raw: { region: "GLOBAL", quota: {...} } }`: the web card shows `Region GLOBAL`, the panel showed nothing. | For a snapshot without `raw.lines` and with `raw.quota`, the decoder adds `Plan` (`planName`) and `Region` (`region`) details. | `testDecodesPlanAndRegionOfAQuotaSnapshotAndFlagsBadges` | `UsageModels.swift` |
| P3 | An account whose only line is `Status: No usage data` became visible by default. | `UsageDetail.isBadge`; `UsageAccount.valueCount` counts non-badge details and `hasReading` uses it. Visibility default, settings order and settings subtitle follow `hasReading` and `valueCount`; "No quota reported" shows only when the card has no row. | `testDecodesPlanAndRegionOfAQuotaSnapshotAndFlagsBadges`, `testFurtherDetailsMakeAnAccountVisibleAndBadgesAloneDoNot` | `UsageModels.swift`, `ProviderVisibilitySettings.swift`, `AccountCardView.swift` |
| P4 | Two accounts of one provider with `[Account badge, progress, progress, text]`: the web column shows the text directly, the panel put it behind Details. | Before the split, the decoder drops `Account` badges (round 2, P11: leaves them out of the line count only) for a provider with two or more enabled accounts whose snapshot has lines or a quota (the web's card grouping). | `testGroupedAccountsDropAccountBadgesBeforeTheSplit` (renamed in round 2, see P11) | `UsageModels.swift` |
| P5 | Label `"Today "`: the panel matched the trimmed label and showed it directly; the web hides it. | Summary membership uses the label as sent; the displayed label stays trimmed. | `testSplitCountsRawLinesMatchesExactLabelsAndKeepsRepeatedLabelsApart` | `UsageModels.swift` |
| P6 | A credit expiring in four to seven days (tone `week`) rendered like `normal`. | `week` uses the primary color. | None: view color. | `AccountCardView.swift` |
| P9 | The tests passed when counting decoded details instead of raw lines, without `Included Spend` or `Account`, or with label-only ids. | Fixtures for each. The raw-count assertions passed before the repair and guard the existing behavior. | `testSplitCountsRawLinesMatchesExactLabelsAndKeepsRepeatedLabelsApart`, `testGroupedAccountsDropAccountBadgesBeforeTheSplit` (renamed in round 2, see P11) | `UsageContractTests.swift`, `DashboardVisibilityTests.swift` |
| P10 | The guide said a quota-free account shows every value directly. | "Read The Menu" and "Choose Which Providers Appear" rewritten; plan updated. | None: documents. | `docs/macos-menu-bar.md`, plan |

No change: P5 numeric text values (all 31 `ctx.line.text` calls in `plugins/*/plugin.js` and the
native providers pass strings), P7 date-only expiry (the Codex plugin, the only producer of badge
`expiresAt`, emits `ctx.util.toIso`), P8 countdown text (the panel uses one duration format for
reset and expiry countdowns).

Real-data check: the saved snapshots of 2026-12-01
(`openusage_webui-artifacts/2026-12-01-panel-details/`) decoded with a temporary test after the
repair: MiniMax shows `Region GLOBAL` directly; Claude Code, Codex, Colab, Cursor, Grok and
Antigravity split as before the repair (`decoded-split.txt`, `decoded-split-r2.txt`).

## Round 2 repairs

| ID | Reproduction | Repair | Tests | Files |
| --- | --- | --- | --- | --- |
| P11 | Two accounts of one provider with `[Account badge, progress, progress, text]`: after P4 the panel removed the badge; the web shows its text as the column heading. | The badge is left out of the line count only; as a summary line it stays in `details`. | `testGroupedAccountsLeaveAccountBadgesOutOfTheLineCountOnly` | `UsageModels.swift` |
| P12 | The grouping test passed with the enabled or has-lines condition removed; exact matching was tested for a text label only. | A disabled sibling with lines, a sibling with an empty snapshot, and a badge label `"Status "`. These assertions passed before the repair and guard the existing behavior. | `testGroupedAccountsLeaveAccountBadgesOutOfTheLineCountOnly`, `testSplitCountsRawLinesMatchesExactLabelsAndKeepsRepeatedLabelsApart` | `UsageContractTests.swift` |

Red commit `8e42e5a` (69 tests, 4 assertion failures in 1 test); repair commit `ddbf9fa` (69 tests
pass). App build: `~/Applications/aisubdash-carddetails-r3`.

## Round 3 repairs

| ID | Reproduction | Repair | Tests | Files |
| --- | --- | --- | --- | --- |
| P13 | With the `raw.quota` branch of `hasCardLines` removed, every test passed. | A Kimi account with lines and a sibling with only a quota: the account shares a card and keeps all lines in `details`. With the branch removed, the test fails 2 assertions (mutation check); with it, the test passes. No source change. | `testGroupedAccountsLeaveAccountBadgesOutOfTheLineCountOnly` | `UsageContractTests.swift` |
| P14 | The P4 and P9 rows named the round 1 test and behavior; the round 2 line had no commit hashes. | Rows annotated; hashes added. | None: document. | this file |

Sol reviewed `main..9ead95f` after these repairs and approved with four LOW findings.

| ID | Reproduction | Repair | Tests | Files |
| --- | --- | --- | --- | --- |
| P15 | An `Account` badge with a long email in the 400-point panel: the value is limited to one line and has no tooltip. | The value row shows the full value as a tooltip. | None: XCTest has no menu bar panel. | `AccountCardView.swift` |
| P16 | With `hasCardLines` requiring a non-empty `lines` array, every test passed. | A Copilot account with lines and a sibling with `raw.lines: []`: the account shares a card. With the mutation, the test fails 2 assertions. No source change. | `testGroupedAccountsLeaveAccountBadgesOutOfTheLineCountOnly` | `UsageContractTests.swift` |
| P17 | With `valueCount` counting badges in `moreDetails` as values, every test passed. | An account whose only detail is a badge in `moreDetails` stays hidden with a value count of zero. With the mutation, the test fails 3 assertions. No source change. | `testFurtherDetailsMakeAnAccountVisibleAndBadgesAloneDoNot` | `DashboardVisibilityTests.swift` |
| P18 | The guide described the expiry colors as thresholds against the current time; the color comes from the tone in the latest snapshot. | Guide reworded: live countdown, color from the latest reading as on the web card. | None: document. | `docs/macos-menu-bar.md` |

Test commit `95c04db`; repair commit `7941d04` (69 tests pass). App build: `~/Applications/aisubdash-carddetails-r4`.

Sol re-reviewed the remediation `9ead95f..3bdb6e4` and approved with two LOW findings, repaired
without another review round (one remediation re-review per target).

| ID | Reproduction | Repair | Tests | Files |
| --- | --- | --- | --- | --- |
| P19 | With `valueCount` counting badges in `moreDetails` that have a value, the P17 fixture (a badge without a value) passed. | The fixture badge has the value `Disabled`, as the Grok `Pay as you go` badge does. With the mutation, the test fails 3 assertions. No source change. | `testFurtherDetailsMakeAnAccountVisibleAndBadgesAloneDoNot` | `DashboardVisibilityTests.swift` |
| P20 | The guide said "less than a day" where the Codex plugin assigns `urgent` at one day or less, and did not say that the row turns muted at expiry. | Guide: thresholds "or less", color from the latest reading while the credit is active, **Expired** in a muted color afterwards. | None: document. | `docs/macos-menu-bar.md` |

Test commit `bcbfc77`; the guide wording lands with this fix log entry (69 tests pass). The panel code
is unchanged since the r4 build.

## Owner check

2026-12-01, build `~/Applications/aisubdash-carddetails-r4` (panel code of `7941d04`, unchanged
since): the owner opened the panel on their Mac and reported that the **Details** control expands
and the expected rows appear (P1).
