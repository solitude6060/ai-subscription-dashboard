# Cursor And Grok Build Merger: Implementation Plan

Date: 2026-12-02. Owner request: implement `docs/plans/2026-12-01-grok-build-merger-requirement.md`
(PR #80). Branch `feat/grok-build-merger`, one pull request in three phases, one triple review.

## Evidence Gathered Before Planning

Probe script and log (field names and enum values only, no tokens, ids or emails):
`../openusage_webui-artifacts/2026-12-02-grok-build-merger/probe_shapes.py` and `probe-*.log`,
run 2026-12-02 00:37 +0800 (log `probe-20261202T0037.log`) against the owner's live accounts (legacy Cursor Ultra plan, separate
xAI Grok subscription, not unified).

| Question | Observation | Consequence |
| --- | --- | --- |
| Where does Grok Build 2.x keep a Cursor-account sign-in on Linux? (requirement open question 1) | `$GROK_HOME/auth.json`, entry key `cursor::session`, fields `key`, `refresh_token`, `expires_at`, `auth_mode`, `oidc_issuer` (`https://cursor.com`). On this host `GROK_HOME=~/.grok-cursor`, set by the `~/.local/bin/agent` wrapper. | New credential source for the Cursor provider. |
| Is that `key` usable against `DashboardService`? | Same JWT shape as the legacy CLI `accessToken` (`iss` `https://authentication.cursor.sh`, `aud` `https://cursor.com`, `type` `session`). `GetPlanInfo` and `GetCurrentPeriodUsage` both returned HTTP 200 with the same field set as the legacy token. | The source needs no token exchange. |
| Legacy CLI token lifetime | `~/.config/cursor/auth.json` `accessToken` expires 2027-01-25T03:52:29Z and is never refreshed (the legacy CLI has no command on this host any more). The 2.x `cursor::session` key expires 2027-01-30T05:15:05Z and the 2.x CLI refreshes it. | Once the legacy token expires, the 2.x source keeps the Cursor card working. An expired legacy token must fall through to the next source. |
| Grok-account sign-in | `~/.grok/auth.json`, entry key `https://auth.x.ai::<client id>`, `oidc_issuer` `https://auth.x.ai`. `~/.grok/bin` holds `grok` and `agent` (1.x); `~/.grok/config.toml` has `build = "legacy"`. `~/.grok-cursor/bin` holds `agent-host` (2.x). | `bin/agent-host` marks a home owned by 2.x. |
| Cursor legacy plan shape | `GetPlanInfo.planInfo.includedUsagePeriod = "INCLUDED_USAGE_PERIOD_MONTHLY"`, no `isMerged`. | **Corrects the requirement**: a legacy account does carry `includedUsagePeriod`. Unified = `isMerged === true` or `includedUsagePeriod` ends in `WEEKLY`; legacy = `MONTHLY`, or absent `isMerged` and absent `includedUsagePeriod`. |
| Grok credits shape on a non-unified account | `config` carries `currentPeriod` (`USAGE_PERIOD_TYPE_WEEKLY`), `creditUsagePercent`, `onDemandCap`, `onDemandUsed`, `productUsage` (`GrokBuild`, `GrokChat`), `isUnifiedBillingUser`, `prepaidBalance`, **`topUpMethod`**, `billingPeriodStart`/`End`. | **Corrects the requirement**: `topUpMethod` is present on a non-unified account, so it is not a unified marker. Only a `GrokBot` product counts. |

Third-party reference: `stealth-factory/opscope` at the revision in
`0de2030c2a037933784c4323d10c5b40d5ab4b39` (also in `../openusage_webui-artifacts/2026-12-02-grok-build-merger/opscope-ref/REVISION`)
(`widgets/src/widgets/agent-usage/cursor.rs`, `grok.rs`; AGPL-3.0). Used for API field names only;
no code is copied. Its unified rules (`cursor.rs:668-677` any `includedUsagePeriod`;
`grok.rs:1047` any `topUpMethod`) contradict the local observations above and are not adopted.
Field names taken from it, unverified on this host: `GetUserPrepaidBilling` → `fundedCents`,
`availableCents`, `spentThisMonthCents`; `GetHardLimit` → `hardLimit` in dollars (`2147483647` =
no limit), `hardLimitPerUser`, `noUsageBasedAllowed`. It also reports that unified Grok answers omit
`creditUsagePercent` and that an unnamed `productUsage` entry is Cursor's share.

## Phase 1: Credential Discovery (real trigger on this host)

Grok plugin (`plugins/grok/plugin.js`):

1. Auth path `$GROK_HOME/auth.json` when `GROK_HOME` is set, else `~/.grok/auth.json`.
2. Select entries by account kind: key prefix `https://auth.x.ai::` or `oidc_issuer` `https://auth.x.ai`.
   Never use a `cursor::` entry, which would send a Cursor token to xAI hosts. When
   `OPENUSAGE_GROK_AUTH_ENTRY` names an entry key, use that entry only.
3. When the home is owned by 2.x (`<home>/bin/agent-host` exists), do not refresh or write back:
   use the token while it is valid, otherwise show the login hint. Homes owned by 1.x keep today's
   refresh and write-back (their token lasts about 6 hours).

Cursor plugin (`plugins/cursor/plugin.js`):

4. Legacy CLI file at `$XDG_CONFIG_HOME/cursor/auth.json` when `XDG_CONFIG_HOME` is set.
5. New source after the legacy CLI file: the `cursor::session` entry (key prefix `cursor::`, or
   `oidc_issuer` `https://cursor.com`) in `<grok home>/auth.json`. Grok homes are tried in this
   order: `OPENUSAGE_CURSOR_GROK_HOME`, `GROK_HOME`, `~/.grok`, then the other `~/.grok*`
   directories in name order. The scan is needed because the service runs without the wrapper's
   `GROK_HOME` (this host: `~/.grok-cursor`). Read only: never refresh it and never write it back.
   The 2.x CLI owns its refresh token.
6. An expired legacy CLI token (JWT `exp` in the past) falls through to the next source.
7. Pinned homes: an account home that contains `bin/agent-host` or an `auth.json` with a `cursor::`
   entry sets `OPENUSAGE_CURSOR_GROK_HOME` and reads only that source. An account home that is a CLI
   config root (`auth.json` with `accessToken`, no `User/globalStorage/state.vscdb`) reads only that
   file. Otherwise it behaves as today (desktop config root).

Accounts (`packages/providers/src/account-detect.ts`, `applyProviderHomeEnv`):

8. Detect does not list Grok homes as extra Cursor accounts: the default chain (item 5) already
   reads them, and listing the same sign-in again would draw the account twice.
9. Overlay guard: a desktop config root reached through a symbolic link resolves to its real path,
   and a root whose real path equals an already listed root is not listed again.

Docs: `docs/providers/cursor.md` and `docs/providers/grok.md` describe the sources and their order.
The macOS limit goes in `docs/providers/cursor.md`: the macOS legacy CLI uses global keychain
services, so only one legacy CLI account is possible there.

## Phase 2: Naming

- Card names: `cursor` → `Grok Build (Cursor account)`; `grok` → `Grok (xAI account)`. Provider ids
  stay `cursor` and `grok`, so stored history, account ids and window keys stay valid.
  Files: `packages/providers/src/registry.ts`, `apps/web/src/provider-ui.ts`,
  `apps/server/src/cli-status.ts` (add a display name for `grok`), both provider docs, the README
  provider tables. The macOS app takes names from the server; its tests carry names only as
  fixture data and need no change.
- Monthly labelling: line labels stay unchanged, because `quotaWindowKey`
  (`packages/providers/src/quota-observations.ts:80`) derives the window key from the label and a
  renamed label would cut the Allowance history. The legacy plan text gains the period instead, for
  example `Ultra · Monthly`.

## Phase 3: Unified Plan (fixtures only)

The owner's routing rules forbid unifying the accounts, so this phase cannot be checked live on
this host. Every unified branch is built from fixtures. When a response is not clearly unified,
the output is today's.

Cursor plugin:

1. Classify each refresh as legacy, unified or unknown using the corrected rule above. Unknown keeps
   today's rendering and writes one log line per refresh.
2. Unified rendering: one progress line labelled `Weekly Pool` (window key `cursor:weekly-pool`,
   new key, so monthly `cursor:total-usage` cycles are not continued); no Auto usage or API usage
   lines; a `Prepaid Credit` line from `GetUserPrepaidBilling` when `fundedCents > 0`; a monthly
   additional-usage line from `GetHardLimit`, where `hardLimit >= 2147483647` shows `No limit` and is
   never formatted as money. These two calls run only for unified accounts.
3. `quota-view.ts:91` and `allowance-estimate.ts:181` treat `cursor:weekly-pool` like
   `cursor:total-usage`; `quota-observations.ts` admits `weekly-pool` as a Cursor account label.

Grok plugin:

4. Unified marker: a `productUsage` entry with `product === "GrokBot"`. `topUpMethod` and
   `isUnifiedBillingUser` are not markers. A missing `creditUsagePercent` with a valid weekly period
   must not crash. On a unified answer the plugin then emits no Weekly line; on an account on its own plan a missing value stays 0% (proto3 omits zero values).

Server (the dashboard view, the summary and Allowance):

5. Shared pool: when the Cursor card shows `Weekly Pool`, the Grok reading carries the `GrokBot`
   marker, and the Grok `Weekly` line has the same `resetsAt` and `periodDurationMs` to the
   millisecond, the Grok `Weekly` line is replaced by a text line pointing to the Cursor card and is
   left out of Allowance and the summary. Any mismatch keeps both cards independent.

## Acceptance Tests (fixtures hold field shapes only)

1. Legacy Cursor (monthly, `planUsage.limit` present, `includedUsagePeriod` `MONTHLY`, no `isMerged`):
   lines equal today's output; the plan text gains `· Monthly`.
2. Legacy Grok (weekly `currentPeriod`, `topUpMethod` present, products `GrokBuild`/`GrokChat`):
   the `Weekly` line equals today's output. Regression for the corrected marker.
3. Unified, same account: one pool line across both cards, prepaid credit shown, `No limit` for
   `2147483647`, Allowance counts the pool once.
4. Different accounts (legacy Cursor monthly plus Grok weekly): two cards, two quotas.
   A second Cursor CLI account under an `XDG_CONFIG_HOME` overlay reads its own `auth.json`.
5. Unknown Cursor shape: today's rendering, one log line, no crash.
6. Grok `auth.json` with an xAI entry and a `cursor::` entry: the xAI entry is used. With
   `OPENUSAGE_GROK_AUTH_ENTRY` the named entry is used. A 2.x-owned home is never written.
7. Cursor: the `cursor::session` source is used when the legacy file is missing or expired, and it is
   never written.

## Deferred, With Reasons

- Grok as a multi-account provider: the owner has one xAI account; the second home on this host
  (`~/.grok-cursor`) holds a Cursor-account sign-in, which phase 1 reads through the Cursor provider.
- `GetMonthlyBillingCycle` for the additional-usage reset (requirement open question 4) and usage
  events for unified accounts (open question 5): no unified account is available to measure.
- macOS: the requirement's open question 1 for macOS stays open; no Mac 2.x install was inspected.

## Delegation And Gates

- Implementer: Cursor CLI `grok-4.7-xhigh-fast` through `ext-worker` (owner preference
  2026-11-30), writing in `../openusage_webui-wt-grok-merger`. TDD: a `test:` commit before each
  `feat:`/`fix:` commit.
- Gates: `bun run build`, `bun run test --run`, `bun run test:webui`; triple review of the PR head
  (lane 2 substitution recorded if AGY is still out of quota). Merge and redeploy need owner
  approval.

## Verification On Real Accounts (2026-12-02 01:22 +0800)

Script `../openusage_webui-artifacts/2026-12-02-grok-build-merger/smoke/smoke.sh`: a temporary server on
127.0.0.1:6740 with a `sqlite3` backup copy of the live database (integrity `ok`), refreshing only the
named providers, stopped by PID.

- Round `real` (real HOME): `cursor` refresh ok, plan `Ultra · Monthly`, lines Total usage, Included
  Spend, Auto usage and API usage as before, classified legacy. `grok` refresh ok, `Weekly` 12% kept,
  no `Unified Plan` badge although the response carries `topUpMethod`. Card names
  `Grok Build (Cursor account)` and `Grok (xAI account)`.
- Round `grokhome` (HOME holding only a link to `~/.grok-cursor`): `cursor` refresh ok with the same
  lines, so the `cursor::session` source alone serves the card. The SHA-256 of
  `~/.grok-cursor/auth.json` was unchanged afterwards.
- The unified branch has no live check (no unified account).

## Rules Added In Review

The review (`docs/reviews/2026-12-02-grok-build-merger-review.md`) added these rules to the contract:

- A failed `GetPlanInfo` is classified unified only when the usage answer has `planUsage.totalPercentUsed` and a billing cycle above 0 and at most 8 days (R1-4, R2-5).
- Additional Usage spend: `spentThisMonthCents` from the prepaid answer, then `spendLimitUsage.individualUsed`, then 0 (R1-5, R2-4).
- The shared-pool match uses only enabled Cursor cards and runs only in the server refresh; the offline `cli-status --refresh` stores plugin output unchanged (R1-3, R2-1, R2-2).
- An auth entry carrying the other vendor's key prefix or issuer is rejected by both plugins and by account detection (R1-6, R1-7).
- Cursor account homes are compared by real path on create and on a home-path change (R1-2, R2-6).

## Verification At The Final Head (2026-12-02 02:06 +0800)

- `smoke.sh` re-run at `0f8da20e` (logs `smoke/real-20261202T0206.log`, `smoke/grokhome-20261202T0206.log`; the earlier run is in `smoke/run-ab244afc/`): same results as above, `Ultra · Monthly` legacy lines, Grok `Weekly` kept with no `Unified Plan` badge, the `cursor::session` source alone serves the card, `~/.grok-cursor/auth.json` unchanged.
- Redaction audit (AGENTS.md plugin rule) against `src-tauri/src/plugin_engine/host_api.rs`: the two new requests send `{}` and return amounts and flags only (`fundedCents`, `availableCents`, `spentThisMonthCents`, `hardLimit`, `hardLimitPerUser`, `noUsageBasedAllowed`); new log lines carry plan enum values and file paths, a pattern the plugins already used; tokens in auth entries are JWTs covered by the `eyJ` rule. No gap found.
- `src-tauri` is compiled only by `.github/workflows/publish.yml` on release tags; PR CI does not build it, so the R1-1 whitelist edit has not been compiled.
- The macOS panel mirrors the web summary allowlists (`apps/macos/Sources/AisubdashCore/UsageModels.swift:296-297`) and was not updated: on a unified account it puts `Additional Usage`, the shared-pool text and the `Billing` badge behind Show Details. Recorded as a follow-up.
