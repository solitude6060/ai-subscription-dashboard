# Grok (xAI account)

Tracks Grok Build credit usage from the local Grok CLI login.

> Reverse-engineered, undocumented API. May change without notice.

Cursor was renamed Grok Build on 2026-11-30. The card named `Grok Build (Cursor account)` reads the Cursor account and `Grok (xAI account)` reads the xAI account, and both keep their history.

## Overview

- **Protocol:** REST (plain JSON)
- **Base URL:** `https://cli-chat-proxy.grok.com/v1`
- **Auth:** cached Grok CLI token from `$GROK_HOME/auth.json` when `GROK_HOME` is set, otherwise `~/.grok/auth.json`
- **Refresh:** Grok CLI refresh token from the same file, except a home owned by Grok Build 2.x
- **Usage:** weekly shared pool percent from the CLI credits response
- **Local spend tiles (WebUI):** Today / Yesterday / Last 30 Days from Grok CLI session transcripts, using recorded cost
- **Tokens page:** daily per-model totals from Grok CLI session transcripts under `~/.grok/sessions/**/updates.jsonl`
- **Plan source:** `GET /settings` (`subscription_tier_display`)
- **Reset period:** current weekly period from the credits response

This is the Grok Build CLI provider. SuperGrok and other unified-billing accounts use a weekly shared pool. The older monthly credits meter is no longer shown. Cursor-billed Grok usage stays under Grok Build (Cursor account).

## Setup

1. Install and sign in to the Grok CLI:

```bash
grok login
```

2. Enable the Grok plugin in OpenUsage settings.

OpenUsage reads the same local auth file that the Grok CLI uses. `GROK_HOME` selects that home. When `GROK_HOME` is unset, the file is `~/.grok/auth.json`. A refreshed token is written back to the same path that was read.

An entry is used when its key starts with `https://auth.x.ai::`, or its `oidc_issuer` is `https://auth.x.ai`, and it has no Cursor marker. A key starting with `cursor::`, or `oidc_issuer` `https://cursor.com`, is skipped even when the other marker says xAI. When `OPENUSAGE_GROK_AUTH_ENTRY` is set, only the entry with that exact key is eligible. If that key is missing, OpenUsage reports that Grok is not logged in.

A home that contains `bin/agent-host` is owned by Grok Build 2.x. OpenUsage uses the token while it is not expired. It does not call the refresh endpoint and it does not write `auth.json`. When that token is expired, run `grok login` again. A home without `bin/agent-host` still refreshes before expiry when a `refresh_token` is present, and writes the same `auth.json`. If refresh fails, run `grok login` again.

## Endpoint

### GET /billing?format=credits

Returns the current weekly pool, reset window, and pay-as-you-go cap. This is the same call the Grok CLI makes.

#### Headers

| Header | Required | Value |
|--------|----------|-------|
| Authorization | yes | `Bearer <token from $GROK_HOME/auth.json, or ~/.grok/auth.json>` |
| X-XAI-Token-Auth | yes | `xai-grok-cli` |
| Accept | yes | `application/json` |

#### Response

```json
{
  "config": {
    "creditUsagePercent": 45,
    "currentPeriod": {
      "type": "USAGE_PERIOD_TYPE_WEEKLY",
      "start": "2026-08-16T17:26:56.286320+00:00",
      "end": "2026-08-23T17:26:56.286320+00:00"
    },
    "onDemandCap": { "val": 0 },
    "isUnifiedBillingUser": true
  }
}
```

Zero values may be omitted. A missing `creditUsagePercent` does not fail the refresh. It omits Weekly only on a unified (`GrokBot`) answer; otherwise it is 0%. A present value, including 0, still draws the Weekly line. A missing `onDemandCap`, or `onDemandCap` as `{}`, means pay-as-you-go is disabled.

Used fields:

- `creditUsagePercent` — weekly shared pool used, 0–100
- `currentPeriod.type` — `USAGE_PERIOD_TYPE_WEEKLY` shows the Weekly line
- `currentPeriod.start` / `currentPeriod.end` — weekly window and reset time
- `onDemandCap.val` — pay-as-you-go cap; omitted, `{}`, or `0` means disabled

Accounts that still report a non-weekly period have no Weekly line. Pay as you go and the plan name still appear.

## Unified plan

The credits response is unified only when `config.productUsage` contains an entry whose `product` is `GrokBot`. `topUpMethod`, `prepaidBalance`, and `isUnifiedBillingUser` are not markers. A measured non-unified account can carry all three, with products `GrokBuild` and `GrokChat`, and still shows the Weekly line with no unified badge.

A unified response adds a badge, label `Billing`, text `Unified Plan`.

This unified branch was built from third-party field shapes in `stealth-factory/opscope` revision `0de2030c2a037933784c4323d10c5b40d5ab4b39`. It has not been checked against a unified account.

## Shared pool

On a Grok refresh, the stored snapshot is adjusted when three things are true: the snapshot has the `Billing` / `Unified Plan` badge, it has a Weekly progress line, and some Cursor snapshot of an enabled Cursor card (`cursor` or `cursor:<account>`) has a `Weekly Pool` progress line whose `resetsAt` and `periodDurationMs` equal that Weekly line to the millisecond (`resetsAt` is compared with `Date.parse`). The Weekly progress line is then replaced by the text line `Shared pool, shown on Grok Build (Cursor account)`. Quota history, Allowance, and the summary count that pool on the Cursor card only. The match runs in the server refresh only; `cli-status --refresh` with the server stopped stores the Grok answer unchanged until the next server refresh. If the badge is missing, the Cursor card is disabled, the Cursor card only has Total usage, or the windows differ by even 1 ms, both cards stay as they were. Cursor additional usage is the text `No limit` when `hardLimit` is greater than or equal to 2147483647. That number is never formatted as money.

### GET /settings

Returns remote CLI settings. OpenUsage reads `subscription_tier_display` from this response and shows it as the provider plan label, for example `SuperGrok Heavy`.

## Local Spend

Today, Yesterday, and Last 30 Days on the WebUI dashboard card come from completed turns in `~/.grok/sessions/**/updates.jsonl`, or `$GROK_HOME/sessions/**/updates.jsonl` when that environment variable is set. Costs use the CLI's recorded cost. Turns without a recorded cost contribute tokens and $0; a period with no recorded costs shows tokens only. No model price estimate is added. These totals are separate from the weekly pool and do not include Cursor-billed Grok usage.

The card and Tokens page use the same completed turns during a Grok refresh. Each `turn_completed` row contributes per-model `inputTokens` and `outputTokens`. `reasoningTokens` are already inside `outputTokens` and are not added again. Copied session transcripts count once per `eventId` and model. Child, resumed, and forked sessions are included. The same turns are also grouped by UTC hour into a separate `token_hourly` table that only the Allowance page reads, so its measured span can start and end at hour boundaries. A missing or unreadable session directory does not fail the weekly refresh.

A card period with no tokens is omitted. Today and Yesterday use the server's local time zone; Last 30 Days covers the rolling 30 × 24 hours ending at refresh time. Grok rows on the Tokens page keep UTC days, so totals can differ at day boundaries. The capped `unified.jsonl` debug log is not used.

These spend tiles are available in the WebUI. The Tauri desktop app shows the weekly pool and pay-as-you-go status without Grok spend tiles.

## Displayed Lines

| Line | Description |
|------|-------------|
| Weekly | Percent of the shared weekly pool used. A missing `creditUsagePercent` omits Weekly only on a unified (`GrokBot`) answer; otherwise it is 0%. Replaced by a text pointer when the window matches Cursor's Weekly Pool (see Shared pool). |
| Billing | Badge `Unified Plan` when `productUsage` contains `GrokBot` |
| Today / Yesterday / Last 30 Days | WebUI session tokens and recorded cost; tokens only when no costs are recorded |
| Pay as you go | Disabled, or the configured pay-as-you-go cap |

The Tokens page lists this provider as **Grok (xAI account)**. Its token totals come from session transcripts, not from the weekly pool and not from Grok Build (Cursor account).

## Errors

| Condition | Message |
|-----------|---------|
| Missing auth file | "Grok not logged in. Run `grok login`." |
| Expired token with no refresh token | "Grok auth expired. Run `grok login` again." |
| Refresh token rejected | "Grok auth expired. Run `grok login` again." |
| 401/403 after retry | "Grok auth expired. Run `grok login` again." |
| HTTP error | "Grok billing request failed (HTTP {status}). Try again later." |
| Network error | "Grok billing request failed. Check your connection." |
| Invalid response | "Grok billing response changed." |
