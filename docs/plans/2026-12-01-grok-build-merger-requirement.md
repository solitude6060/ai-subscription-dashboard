# Requirement: Cursor And Grok Build Merger

Date: 2026-12-01. Status: requirement only, no implementation. GitHub issues are disabled on this repository, so this file stands in for the issue (`tracker.md` points here).

## Terms

The rename makes the old names ambiguous. This document uses:

- **Cursor provider**: plugin `cursor` (`plugins/cursor/plugin.js`), card name `Cursor` (`packages/providers/src/registry.ts:30`). It reads Cursor accounts and Cursor's `DashboardService` API.
- **Grok provider**: plugin `grok` (`plugins/grok/plugin.js`), card name `Grok Build` (`registry.ts:33`). It reads the xAI Grok CLI sign-in and `cli-chat-proxy.grok.com` billing.
- **Legacy Cursor plan**: a Cursor subscription bought before The X Subscription. The pricing page now calls these "legacy Grok Build plans".
- **Unified account**: an account switched to The X Subscription (one weekly pool shared by Grok and Grok Build).
- **Legacy CLI** / **unified CLI**: the Cursor CLI (`agent`, `cursor-agent`) before and after it is replaced by Grok Build TUI 2.x.

So the card that today reads "Grok Build" tracks the xAI account, and what the vendor now calls "Grok Build plans" is tracked by the card named "Cursor". Item 4 deals with this.

## What Changed Upstream (read 2026-12-01)

First-party sources:

- [Cursor is now Grok Build](https://grok.com/news/cursor-is-now-grok-build) (2026-11-30): Cursor desktop becomes the Grok Build desktop app. The Grok Build TUI runs Cursor's agent harness and third-party models. "Command-line and API automations calling `agent` will keep working as written."
- [What's new in the Terminal UI](https://docs.grok.com/build/whats-new): Grok Build 2.0 prints a version starting with `2.` and asks for a new sign-in on first start. It keeps reading `~/.grok/config.toml`. To go back to 1.x, set `channel = "stable"` and `build = "legacy"` under `[cli]`, then run `grok update`. To go back to the legacy Cursor CLI, run `cursor-agent update --channel cursor`. The page says that if `agent --version` prints a line starting with `grok`, it is Grok Build, and anything else is the legacy CLI. It also says "both sign-ins are kept", but not where.
- [Pricing and plans](https://grok.com/help/account-and-billing/pricing): legacy plans keep **two monthly pools**, Grok Build Models and Other Models, plus on-demand usage. The X Subscription has **one weekly pool** for Grok Build models, shared across Grok Build and Grok. On Premium and above, third-party models are paid from prepaid credit. Switching is optional.
- [Unify accounts](https://docs.grok.com/x-subscription/unify-accounts): unification merges the chosen Cursor and Grok accounts into one account with one plan and one bill. It is permanent. Accounts with different emails stay separate unless the user picks them.

Third-party reports (not verified here):

- [stealth-factory/opscope#379](https://github.com/stealth-factory/opscope/issues/379) (closed, implemented) measured a unified account on 2026-10-13:
  - `GetPlanInfo`: top-level `isMerged: true`; `planInfo.includedUsagePeriod: "INCLUDED_USAGE_PERIOD_WEEKLY"`; `includedUsageResetsAt`.
  - `GetCurrentPeriodUsage`: `billingCycleStart`/`End` span 7 days; `planUsage.limit` and `includedSpend` are gone; `spendLimitUsage` is `{limitType: "user"}` when the user sets no limit.
  - `GetUserPrepaidBilling`: prepaid balance; `GetHardLimit`: `2147483647` means no limit.
  - Grok credits response: `topUpMethod`, plus a `GrokBot` entry in `productUsage`, marks a unified account. `isUnifiedBillingUser` was already `true` before the merge, so it identifies nothing. The Grok `currentPeriod` equals Cursor's weekly window to the millisecond on the same account.
  - Usage events stopped after the merge.
- [mateusz-klatt/iris#512](https://github.com/mateusz-klatt/iris/issues/512) (open) reports that an automatic update turned `~/.local/bin/{agent,cursor-agent,grok}` into links to Grok's binary, and that `cursor-agent --version` printed `grok 2.0.5`. The first-party page above does not say that `--channel grok` repoints `grok`.

First-party evidence in this repository: `handover.md` (2026-11-25) records that on a legacy account `GetPlanInfo` returned no `isMerged`. The upstream reference copy (`../openusage-upstream-ref`, `bb7de176`, 2026-10-10) handles none of `isMerged`, `includedUsagePeriod` or prepaid billing. Only a Grok fixture carries `topUpMethod` and `isUnifiedBillingUser` (`Tests/OpenUsageTests/GrokCreditsConfigFixtures.swift:13-14`).

## Current Code (main `606daa8b`)

Cursor provider:

- Credentials, in this order (`plugins/cursor/plugin.js:182-253`):
  1. Desktop `state.vscdb` (`:2-5`), or a path from `OPENUSAGE_CURSOR_STATE_DB` / `OPENUSAGE_CURSOR_CONFIG_DIR` (`:92-98`). Encrypted `cursor-safe-storage:` values are skipped (`:107-131`).
  2. Keychain services `cursor-access-token` / `cursor-refresh-token` (`:6-7`, `:196-201`).
  3. The CLI file `~/.config/cursor/auth.json` (`:9`, `:137-151`). Only the access token is used, and it is never refreshed. `XDG_CONFIG_HOME` is not honored (`:8`).

  A pinned home skips the keychain and the CLI file (`:196-201`, `:236`).
- `~` resolves to the provider's `HOME` (`packages/providers/src/providers/openusage-plugin.ts:162-163`, `:392-401`).
- Endpoints (`:12-19`):
  - `api2.cursor.sh` `DashboardService`: `GetCurrentPeriodUsage`, `GetPlanInfo`, `GetCreditGrantsBalance`, `/oauth/token`.
  - `cursor.com/api/usage`, `/api/auth/stripe` and `/api/dashboard/get-filtered-usage-events`.
- Fields read:
  - `planUsage`: `totalPercentUsed`, `autoPercentUsed`, `apiPercentUsed`, `limit`, `totalSpend`, `includedSpend`, `remaining`, `bonusSpend`.
  - Usage: `billingCycleStart`/`End`, `enabled`.
  - `spendLimitUsage`: `individualLimit`/`Remaining`, `pooledLimit`/`Remaining`, `limitType`.
  - Plan: `planInfo.planName`.

  `isMerged`, `includedUsagePeriod`, prepaid billing and `GetHardLimit` are not read anywhere in the repository.
- Windows: Total usage, Auto usage and API usage all use the `billingCycleStart`→`billingCycleEnd` span as their period (`:1143-1149`, `:1179-1225`). Requests uses a fixed 30 days (`:857`). On-demand has no reset (`:1228-1240`).
- Accounts: `cursor` is multi-account (`packages/core/src/provider-accounts.ts:2-7`, `:42-47`). Detect lists only desktop config roots that contain `state.vscdb` (`packages/providers/src/account-detect.ts:141-167`). An account sets `OPENUSAGE_CURSOR_CONFIG_DIR` (`:318-323`). A second **CLI** account cannot be tracked on Linux or macOS. An overlay that links `~/.config` entries, such as an `XDG_CONFIG_HOME` overlay for a second CLI account, also exposes the desktop app's `Cursor` directory through a link. If that overlay is added as a Settings account, the provider reads the desktop account's `state.vscdb` instead of the second account.
- The window key `cursor:total-usage` is special-cased in `packages/providers/src/quota-view.ts:91` and `packages/providers/src/allowance-estimate.ts:181`.

Grok provider:

- One auth file, `~/.grok/auth.json` (`plugins/grok/plugin.js:2`). `GROK_HOME` is ignored, but the session token scan honors it (`packages/providers/src/providers/grok-session-usage.ts:26-32`). `loadAuth` takes the first usable entry (`:155-172`). A refresh writes the file back (`:133`).
- Endpoints: `cli-chat-proxy.grok.com/v1/billing?format=credits` and `/v1/settings` (`:3-4`), plus `auth.x.ai/oauth2/token` (`:5`).
- Fields read: `config.currentPeriod.type`/`start`/`end`, `creditUsagePercent`, `onDemandCap.val`; `subscription_tier_display` (`:246-314`). `topUpMethod`, `productUsage`, `prepaidBalance` and `onDemandUsed` are not read.
- Windows: only `USAGE_PERIOD_TYPE_WEEKLY` draws a line, `Weekly` (`:328-337`). Any other period type shows only Pay as you go and the plan (`docs/providers/grok.md:73`).
- Accounts: single account. `grok` is not in `MULTI_ACCOUNT_PROVIDER_IDS`.
- Local data: `~/.grok/sessions/**/updates.jsonl` for tokens and spend tiles (`openusage-plugin.ts:273-281`). `~/.grok/logs/unified.jsonl` is not read.

Neither provider runs or probes a binary. The command names appear only in login hints (`cursor/plugin.js:22-23`; `grok/plugin.js:9`, `:150`). `apps/server/src/cli-status.ts:196-203` has no display name for `grok`.

### What Today's Code Would Show For A Unified Account

This walks the opscope #379 response shape (third-party, unverified) through `plugins/cursor/plugin.js:1037-1244`:

- `planUsage.limit` is missing, but `totalPercentUsed` is present, so none of the fallbacks run (`:1048-1078`).
- **Total usage** shows the weekly pool percent. Its reset and period are weekly (`:1143-1149`), but nothing says "weekly".
- **Included Spend** disappears (`:1192-1202`).
- **Auto usage** repeats Total usage. **API usage** stays at 0% (`:1205-1225`).
- Prepaid credit is not shown. When the user has set no limit, there is no On-demand line.
- The **Billing Cycle** event window becomes the 7-day window (`:1242`), and events may be empty.
- The Grok card shows the same pool as **Weekly**. The dashboard and Allowance would count it twice.
- `cursor:total-usage` would switch from monthly to weekly periods under one key, so Allowance cycles would mix the two lengths.

## Requirement

### 1. Detection

- Classify each Cursor response as legacy, unified or unknown from the response itself, never from a config flag:
  - Unified when `isMerged` is true or `includedUsagePeriod` is weekly.
  - Legacy when neither is present and the period is monthly.
  - Unknown otherwise: render as today and log once.
- Classify the Grok credits response as unified when it has `topUpMethod` or a `GrokBot` product, or when its `currentPeriod` equals a unified Cursor window to the millisecond. Do not use `isUnifiedBillingUser`.
- The dashboard runs no binary, so "legacy CLI vs unified CLI" matters only through where credentials live (item 3). If a CLI version is ever shown, take it from `agent --version` as the docs describe. Optional, not required.

### 2. Quotas And No Double Counting

- **Legacy Cursor plan:** keep the current lines. Label Total usage, Auto usage and API usage as monthly pools. Map them to the vendor's Grok Build Models and Other Models pools only if a source confirms which field is which (see open questions).
- **Grok account on its own plan:** keep the current `Weekly` line.
- **Both products on different accounts** (for example a legacy Cursor Ultra plan plus a separate Grok subscription): two cards, two independent quotas, no merge. This already works as long as each provider reads the right account (item 3).
- **Unified, same account:** draw the weekly pool once.
  - Show one shared-pool line. Do not show Auto usage, or API usage at a permanent 0%, as separate allowances.
  - Show prepaid credit and the monthly additional-usage limit when present. Treat `2147483647` as no limit.
  - The other card points to the shared pool instead of repeating it.
  - Count the pool once in Allowance and the summary.
  - Treat the windows as the same account when they match to the millisecond. Two unified accounts with different windows stay separate.
- **Window key:** a change from monthly to weekly must not continue the old `cursor:total-usage` cycle history as if it were the same window. Use a new key, or start a new period boundary that Allowance respects.

### 3. Credential Discovery After The Move

- **Cursor CLI on Linux:** honor `XDG_CONFIG_HOME` for `cursor/auth.json`. Allow a Settings account whose home is a CLI config root (`<XDG_CONFIG_HOME>/cursor`), not only a desktop `state.vscdb` root. Never follow a desktop `Cursor` directory reached through an overlay link as a separate account.
- **macOS:** the CLI uses global keychain services today, so only one CLI account is possible. State this limit in `docs/providers/cursor.md` until a per-account source is known.
- **Grok provider:** honor `GROK_HOME` for `auth.json`, as the session scan already does. If one auth file holds several sign-ins, choose the entry by account kind or a configured id, not "first usable". Do not refresh and write back a token that the 2.x CLI also owns, because a rotated refresh token could sign the CLI out. The Cursor provider already applies this rule to `auth.json`.
- **Unified CLI (2.x):** where a Cursor-account sign-in and a Grok-account sign-in live, on Linux and macOS, is not observed yet. This item stays open until one 2.x install is inspected (file and key names only).

### 4. Naming

- Rename the `Cursor` card to show the new brand while keeping the two accounts apart, for example `Grok Build (Cursor account)` and `Grok (xAI account)`. Then rename the current `Grok Build` card, which tracks the xAI account. Update `registry.ts`, `apps/web/src/provider-ui.ts`, `apps/server/src/cli-status.ts` and both provider docs together.
- Keep the provider ids `cursor` and `grok` so stored history and account ids stay valid.
- A unified same-account view gets one heading, and both source cards stay identifiable.

### 5. Acceptance Criteria And Fixtures

Fixtures contain field shapes only: no tokens, emails or user ids.

1. Legacy Cursor (monthly; `planUsage.limit` present; no `isMerged`): the lines match today's output, apart from labels.
2. Legacy Grok (weekly `currentPeriod`; no `topUpMethod` or `GrokBot`): the `Weekly` line matches today's output.
3. Unified, same account (Cursor `isMerged` plus a weekly period; Grok window equal to the millisecond):
   - one pool line in total;
   - prepaid credit shown;
   - no limit shown as `No limit`, and `2147483647` never shown as money;
   - Allowance counts the pool once.
4. Both products on different accounts (legacy Cursor monthly plus Grok weekly, windows unrelated): two cards, two quotas, nothing merged. A second Cursor CLI account under an `XDG_CONFIG_HOME` overlay is read from its own `auth.json`.
5. Unknown Cursor shape: today's rendering plus one log line, and no crash.
6. A Grok `auth.json` with two entries picks the configured one. A test confirms the 2.x-owned token is not written back.

## Open Questions

1. Where does Grok Build 2.x store a Cursor-account sign-in and a Grok-account sign-in, on Linux and macOS? Does it honor `GROK_HOME`, `XDG_CONFIG_HOME` or `CURSOR_CONFIG_DIR`?
2. Can `agent`/`cursor-agent` move to 2.x while `grok` stays on 1.x, or does `cursor-agent update --channel grok` also repoint `grok`? A third party reports that it does. Does a shared `~/.grok` state then overwrite the 1.x sign-in?
3. For legacy plans, which `planUsage` fields correspond to the Grok Build Models and Other Models pools?
4. After unification, which monthly cycle resets additional usage, `GetMonthlyBillingCycle` or `planInfo.billingCycleEnd`? opscope saw them differ by one day.
5. Do usage events (`get-filtered-usage-events`) still return data for unified accounts? Token history and Allowance depend on them.
6. Does the Grok credits endpoint change for 2.x sign-ins, or does it keep the same `cli-chat-proxy` host and the `X-XAI-Token-Auth` header?

Related tracker items: Cursor team pools and on-demand spend (2026-10-11 open items); Grok tokens-per-percent (2026-10-11); deferred Cursor Extra Usage port (2026-10-19).

## Observed Locally (2026-12-01, Linux, isolated HOME trial)

Commands were run with Cursor CLI 2026.11.22 and 2026.12.01 and Grok CLI 1.0.96. File and key names only were inspected.

- `agent update --help` states that `--channel grok` switches `agent`, `grok`, `cursor-agent` and `cursor agent` to the Grok CLI, and that `--channel cursor` switches back.
- `cursor-agent update --channel grok` installed Grok CLI 2.0.6 as `$GROK_HOME/bin/agent-host` (default `~/.grok`) and pointed `~/.local/bin/{agent,cursor-agent,grok}` at it. `--version` printed `grok 2.0.6 (<hash>, public 1.0.97) [unified]`.
- The switch is recorded in `<Cursor config dir>/grok-switch.json` (`schema: 1`, `state: "active"`, `grokHost.version`, `grokHost.binaryPath`).
- The 2.x binary honors `GROK_HOME`. It did not reuse the Cursor CLI sign-in in `cursor/auth.json`: `whoami` reported `Not logged in` until a new sign-in is made in that `GROK_HOME`. The file and key names written by a Cursor-account sign-in are not observed yet.
- `cursor-agent update --channel cursor` restored the Cursor CLI links, and a later plain `agent update` stayed on the Cursor CLI (2026.12.01).
- Grok CLI 1.x stays on 1.x with `channel = "stable"` and `build = "legacy"` under `[cli]` in `~/.grok/config.toml`.

Consequence for item 3: one machine can hold a legacy Grok CLI sign-in in `~/.grok` and a unified CLI sign-in in a second `GROK_HOME`. The Grok provider therefore needs more than one home, which makes Grok a multi-account provider.

## Measured 2026-12-02 (Linux, owner's live accounts, not unified)

Recorded in `docs/plans/2026-12-02-grok-build-merger.md`, which supersedes the detection rules above where they differ:

- Open question 1 (Linux): a Grok Build 2.x Cursor-account sign-in is the `cursor::session` entry of `$GROK_HOME/auth.json`. Its `key` is accepted by `DashboardService` as a bearer token. The xAI sign-in of Grok CLI 1.x stays in `~/.grok/auth.json` under `https://auth.x.ai::<client id>`.
- Open question 6 (1.x sign-in): the credits endpoint and `X-XAI-Token-Auth` header are unchanged.
- Detection, item 1: a legacy Cursor plan carries `includedUsagePeriod: INCLUDED_USAGE_PERIOD_MONTHLY`, so presence of the field is not a unified marker; only `isMerged: true` or a weekly value is.
- Detection, item 1: a non-unified Grok account returns `topUpMethod`, so `topUpMethod` is not a unified marker; only a `GrokBot` product is.
