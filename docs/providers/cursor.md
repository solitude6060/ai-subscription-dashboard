# Grok Build (Cursor account)

> Reverse-engineered, undocumented API. May change without notice.

Cursor was renamed Grok Build on 2026-11-30. The card named `Grok Build (Cursor account)` reads the Cursor account and `Grok (xAI account)` reads the xAI account, and both keep their history.

## Overview

- **Protocol:** Connect RPC v1 (JSON over HTTP)
- **Base URL:** `https://api2.cursor.sh`
- **Service:** `aiserver.v1.DashboardService`
- **Auth provider:** Auth0 (via Cursor)
- **Client ID:** `KbZUR41cY7W6zRSdpSUJ7I7mLYBKOCmB`
- **Amounts:** cents (divide by 100 for dollars)
- **Timestamps:** unix milliseconds (as strings)

## Plugin metrics

| Metric | Source field | Scope | Format | Notes |
|---|---|---|---|---|
| Credits | `GetCreditGrantsBalance` + `/api/auth/stripe.customerBalance` | overview | dollars | Combined total: active grant total + Stripe prepaid balance (negative `customerBalance`). Used stays based on grant usage. |
| Total usage | `planUsage.totalPercentUsed` | overview | percent (individual) / dollars (team) | Individual accounts use Cursor's combined pool percent. Included Spend is the included dollar amount, a separate reading from that percent. Falls back to computed `(limit - remaining) / limit * 100` only when `totalPercentUsed` is not finite. Free/individual payloads observed on 2026-03-06 may omit `limit`; plugin uses `totalPercentUsed` directly in that case. Team accounts use dollars format and still require `limit`. |
| Included Spend | `planUsage.includedSpend` and `planUsage.limit` | overview | dollars | Individual accounts with a `limit`. Numerator is finite `includedSpend`. When that field is missing and `remaining` is finite, the numerator is `limit - remaining`. The line is omitted when both are missing. Shown as `$X.XX of $Y.YY`. Total usage `usedValue` still prefers `totalSpend`. This dollar amount can differ from Total usage, Auto usage, and API usage. |
| Auto usage | `planUsage.autoPercentUsed` | overview | percent | Cursor Models pool (Cursor's own models, including Grok and Composer). Omitted when the field is missing or non-finite. `limit` is the Included Spend denominator. |
| API usage | `planUsage.apiPercentUsed` | overview | percent | Other Models pool (third-party models). Omitted when the field is missing or non-finite. `limit` is the Included Spend denominator. |
| Requests | `/api/usage` (enterprise) | overview | count | Enterprise accounts only; unchanged from previous behavior |
| On-demand | `spendLimitUsage` | detail | dollars | Only when individual or pooled limit > 0 |
| Last 7 Days | `get-filtered-usage-events` | detail | text | Soft-fail. Sum of event API price + call count + tokens for the last 7 days, followed by top models. Kept in detail with model rows (not promoted to the card summary). |
| Last 7 Days Cost | `get-filtered-usage-events` | detail | barChart | Soft-fail. Daily API price (USD) bars for the last 7 days. Uses theme ink color (no hardcoded black). |
| Last 7 Days Tokens | `get-filtered-usage-events` | detail | barChart | Soft-fail. Daily token bars when events include `tokenUsage`. |
| Billing Cycle | `get-filtered-usage-events` | detail | text | Soft-fail. Same aggregation for the current billing cycle when the cycle starts earlier than 7 days. |
| Billing Cycle Cost / Tokens | `get-filtered-usage-events` | detail | barChart | Soft-fail. Daily cost and token charts for the billing cycle window when shown. |
| Per-model rows | `usageEventsDisplay[].model` | detail | text | Top models by cost within each window (`$X.XX · N calls · tokens`). |
| Events Note | `get-filtered-usage-events` | detail | text | Soft-fail. `Partial sample (page cap)`, `Partial sample (incomplete fetch)`, or `Partial sample (time limit)` when the events deadline stopped the fetch. With no event fetched, the time-limit note and the incomplete-fetch note for a self-contradicting answer (invalid body or entry, changed total, short page, more events than the total) are still shown; an HTTP or network failure before the deadline shows no event lines. |

**Enterprise flow** remains request-based via the REST `/api/usage` endpoint -- unchanged.

## Unified plan

Each refresh is classified from `GetPlanInfo`:

- **Unified** when the top-level field `isMerged` is `true`, or `planInfo.includedUsagePeriod` ends with `WEEKLY`.
- **Legacy** when `includedUsagePeriod` ends with `MONTHLY`, or both `isMerged` and `includedUsagePeriod` are absent. A legacy monthly plan label is `<plan> · Monthly`. The lines stay the ones in the table above.
- **Unified** also when `GetPlanInfo` fails (no plan body), the usage answer has `planUsage.totalPercentUsed`, and its billing cycle is more than 0 and at most 8 days. A failed plan request with a monthly cycle, or without `totalPercentUsed`, stays on the legacy path; its request-based fallbacks apply as before.
- **Unknown** for any other shape, including an unrecognised `includedUsagePeriod`. The lines stay the same as today. One warning is written per refresh and names the two field values. It does not include tokens or account ids.

The unified branch was built from third-party field shapes in `stealth-factory/opscope` revision `0de2030c2a037933784c4323d10c5b40d5ab4b39`. It has not been checked against a unified account.

On a unified account the plan label is `<plan> · Weekly`. One progress line, `Weekly Pool`, replaces Total usage, Auto usage, API usage, and Included Spend. Its window key is `cursor:weekly-pool`, kept separate from legacy `cursor:total-usage` history. Allowance and the quota view prefer a Weekly window, then `cursor:weekly-pool`, then `cursor:total-usage`, then the longest window. Its used value is `planUsage.totalPercentUsed`, its limit is 100, and its reset and period use `billingCycleEnd` and `billingCycleEnd - billingCycleStart` with the same conversion as Total usage. On-demand is unchanged.

`GetUserPrepaidBilling` and `GetHardLimit` run only for a unified account. Both send `{}`.

- `Prepaid Credit` is shown when `fundedCents` is greater than 0. The dollar limit is `fundedCents / 100`. The dollar used value is `(fundedCents - availableCents) / 100`, and a missing `availableCents` counts as 0. A failed call logs a warning and omits the line.
- `Additional Usage` is `Off` when `noUsageBasedAllowed` is `true`. It is the text `No limit` when `hardLimit` is greater than or equal to `2147483647`. That sentinel is never formatted as money. When `hardLimit` is greater than 0 and below the sentinel, the line is a dollar progress bar: the limit is `hardLimit` in dollars, the used value is the prepaid answer's `spentThisMonthCents / 100` when present, otherwise `spendLimitUsage.individualUsed / 100`, otherwise 0, and it has no reset. Any other value omits the line. A failed call logs a warning and omits the line.

When the Grok (xAI account) card has the `Billing` / `Unified Plan` badge and its Weekly progress line has the same `resetsAt` and `periodDurationMs`, to the millisecond, as this `Weekly Pool` line, the Grok Weekly meter is stored as text that points at this card. Allowance and the summary then count the pool once, on this card. A mismatch leaves both cards unchanged.

**Team detection**: an account is treated as "team" when `planName` is `"Team"`, or `spendLimitUsage.limitType` is `"team"`, or `spendLimitUsage.pooledLimit` is greater than `0`. Team accounts display Total usage in dollars; individual accounts display it as a percentage. When `planUsage.limit` is present, that dollar limit is stored with the quota observation. The Allowance page shows a Cursor dollar limit as Included Dollar Limit next to the token estimate, and notes that Cursor's combined pool percent has a different denominator from that dollar limit, while Team plans and plans without that percent use spend divided by the limit. Event prices (`chargedCents`, otherwise `tokenUsage.totalCents`) are stored on the daily token rows. The same events are also grouped by UTC hour into a separate `token_hourly` table that only the Allowance page reads, so its measured span can start and end at hour boundaries. Allowance scales that recorded API price by the Total usage percent and shows it as API Value.

## What The Percent Means

Cursor reports pool percents and an included dollar amount for the same billing cycle. The readings use different denominators.

- **Auto usage** is `autoPercentUsed`, the Cursor Models pool (Cursor's own models, including Grok and Composer).
- **API usage** is `apiPercentUsed`, the Other Models pool (third-party models at their API price).
- **Total usage** on an individual account is `totalPercentUsed`, Cursor's combined pool percent. Upstream OpenUsage uses this structured percentage for Total Usage when Cursor supplies it.
- **Included Spend** is the dollar amount. `limit` is the plan's included dollar amount, in cents. The numerator is finite `includedSpend`. When that field is missing and `remaining` is finite, the numerator is `limit - remaining`. When both are missing, the line is omitted. `totalSpend` adds bonus and stays on Total usage `usedValue`. Cursor's sentence "You've used N% of your included usage" uses included spend divided by `limit`.

Cursor staff wrote on 2026-08-13 that `totalPercentUsed`, `autoPercentUsed`, and `apiPercentUsed` follow an internal metric of their own, and that the usage sentence uses `includedSpend / limit`. Current Cursor docs describe the two monthly pools and show each as a percentage on the Spending tab. Upstream OpenUsage treats the included dollar amount as the older cap, used when the pool percents are absent.

A local quotas read on 2026-10-11 returned four different figures for Total usage, Auto usage, API usage, and included spend divided by `limit`. The quotas payload has no per-pool dollar size, so the weights inside `totalPercentUsed` stay uncalculated here.

Allowance continues to scale tokens and API dollars by the Total usage percent. On that page the Cursor dollar limit is labeled Included Dollar Limit and remains `planUsage.limit`.

## Endpoints

### POST /aiserver.v1.DashboardService/GetCurrentPeriodUsage

Returns current billing cycle spend, limits, and percentage used.

#### Headers

| Header | Required | Value |
|---|---|---|
| Authorization | yes | `Bearer <access_token>` |
| Content-Type | yes | `application/json` |
| Connect-Protocol-Version | yes | `1` |

#### Request

```json
{}
```

#### Response

```jsonc
{
  "billingCycleStart": "1768399334000",   // unix ms (string)
  "billingCycleEnd": "1771077734000",
  "planUsage": {
    "totalSpend": 23222,                  // cents — includedSpend + bonusSpend
    "includedSpend": 23222,               // cents — counted against plan limit
    "bonusSpend": 0,                      // cents — free credits from model providers
    "remaining": 16778,                   // cents — limit minus includedSpend
    "limit": 40000,                       // cents — plan included amount
    "remainingBonus": false,              // true when bonus credits still available
    "bonusTooltip": "...",
    "autoPercentUsed": 0,                 // Cursor Models pool %
    "apiPercentUsed": 46.444,             // Other Models pool %
    "totalPercentUsed": 15.48             // combined pool %; not totalSpend / limit
  },
  "spendLimitUsage": {                    // on-demand budget (after plan exhausted)
    "totalSpend": 0,                      // cents
    "pooledLimit": 50000,                 // cents — team pool (team plans only, optional)
    "pooledUsed": 0,
    "pooledRemaining": 50000,
    "individualLimit": 10000,             // cents — per-user cap
    "individualUsed": 0,
    "individualRemaining": 10000,
    "limitType": "user"                   // "user" | "team"
  },
  "displayThreshold": 200,               // basis points
  "enabled": true,
  "displayMessage": "You've used 46% of your usage limit",
  "autoModelSelectedDisplayMessage": "...",
  "namedModelSelectedDisplayMessage": "..."
}
```

### POST /aiserver.v1.DashboardService/GetPlanInfo

Returns plan name, price, and included amount.

#### Headers

Same as above.

#### Request

```json
{}
```

#### Response

```json
{
  "planInfo": {
    "planName": "Ultra",
    "includedAmountCents": 40000,
    "price": "$200/mo",
    "billingCycleEnd": "1771077734000"
  }
}
```

### POST /aiserver.v1.DashboardService/GetUsageLimitPolicyStatus

Returns whether user is in slow pool, feature gates, and allowed models. Response undocumented.

### POST /aiserver.v1.DashboardService/GetUsageLimitStatusAndActiveGrants

Returns limit policy status plus any active credit grants. Response undocumented.

### GET /api/auth/stripe

Returns subscription and Stripe customer balance metadata from `cursor.com`.

#### Headers

| Header | Required | Value |
|---|---|---|
| Cookie | yes | `WorkosCursorSessionToken=<userId>%3A%3A<access_token>` |

#### Response (partial)

```json
{
  "membershipType": "ultra",
  "subscriptionStatus": "active",
  "customerBalance": -123456
}
```

`customerBalance` is in cents. Negative means customer credit/prepaid balance.

### POST /api/dashboard/get-filtered-usage-events

Unofficial Cursor dashboard endpoint. Returns paginated usage events with per-request model, token, and cost fields. OpenUsage uses cookie auth (`WorkosCursorSessionToken`) plus `Origin: https://cursor.com`.

#### Request body (partial)

```jsonc
{
  "startDate": "1795564800000", // unix ms string, 00:00 UTC
  "endDate": "1795651199999",   // next 00:00 UTC - 1 ms, or now for today
  "page": 1,
  "pageSize": 1000
}
```

OpenUsage fetches events from 00:00 UTC of the earlier of the 7-day window start and the billing cycle start, newest first: today (`[00:00 UTC, now]`), then closed days in ranges of up to 7 days, each starting at 00:00 UTC and ending 1 ms before a later 00:00 UTC. Each range is paged with `pageSize` 1000 and up to 10 pages; `pageSize` 2000 returns HTTP 400. All event requests share a deadline (15 s after the first event request, and at most 25 s after the probe start because the desktop host stops a probe at 30 s); each request timeout is capped to the time left. A first page of `{}` is the API answer for a range without events and counts as an empty range. The first failed, capped or late range ends the fetch; older ranges are then missing from the lines and their stored rows stay as they are. The events are aggregated locally into **Last 7 Days** and **Billing Cycle** windows, daily cost/token bar charts, and the top models by cost. Failures are nonfatal: the main Credits / Total usage card still renders.

Token rows are stored per UTC day and per UTC hour. Each refresh deletes and rewrites every daily row of the UTC days it returns. For a day whose query covered the whole UTC day (a closed day in a 7-day range), it also deletes and rewrites that day's hourly rows (`token_hourly`), so an hour or model that Cursor no longer reports for that day (for example a renamed model) is removed. Today's hourly rows (its query ends at the request time), and hourly rows of a day without a daily row in the refresh, are upserted by hour and model. Rows come only from complete queries, and only for days and hours that start at or after the query start. A query is complete when the totals it reports agree and the event count equals the first reported total (later pages may omit the total), or, when no page carries a total, when a page is shorter than the request `pageSize`. An empty range (`{}`) stores nothing.

Cost prefers positive `chargedCents`, then positive `tokenUsage.totalCents` (API price; numeric or numeric strings). Tokens use `tokenUsage.totalTokens` when present. If a range fails (HTTP error, invalid body or entry, changed total, a short page before the total, more events than the total), hits the events deadline or hits the page cap, window totals append `· partial` and an **Events Note** names the reason (with no event fetched, see the Events Note row above). A query that returns an event outside its requested range stores no rows.

## Authentication

### Token Sources

OpenUsage reads Cursor auth in this order:

1. **Cursor Desktop SQLite**
2. **Cursor CLI keychain**
3. **Legacy Cursor CLI auth file**
4. **Grok Build 2.x home** (read only)

#### 1) Cursor Desktop SQLite (preferred)

Tried in order; first database that has an access or refresh token wins. Refreshed tokens are written back to that same database.

Cursor app 3.31 and later can store these values encrypted (`cursor-safe-storage:v1:...`). OpenUsage cannot read encrypted values, skips that database and uses the next source. If no other source has a token, the card shows `Cursor app sign-in is encrypted` and asks for `agent login`.

| Platform | Path |
|---|---|
| macOS | `~/Library/Application Support/Cursor/User/globalStorage/state.vscdb` |
| Linux | `~/.config/Cursor/User/globalStorage/state.vscdb` |

```bash
# macOS
sqlite3 ~/Library/Application\ Support/Cursor/User/globalStorage/state.vscdb \
  "SELECT value FROM ItemTable WHERE key = 'cursorAuth/accessToken'"

# Linux
sqlite3 ~/.config/Cursor/User/globalStorage/state.vscdb \
  "SELECT value FROM ItemTable WHERE key = 'cursorAuth/accessToken'"
```

| Key | Description |
|---|---|
| `cursorAuth/accessToken` | JWT bearer token |
| `cursorAuth/refreshToken` | Token refresh credential |
| `cursorAuth/cachedEmail` | Account email |
| `cursorAuth/stripeMembershipType` | Plan tier (e.g. `pro`, `ultra`) |
| `cursorAuth/stripeSubscriptionStatus` | Subscription status |

#### 2) Cursor CLI keychain (fallback)

OpenUsage reads Cursor CLI tokens from keychain:

- `cursor-access-token`
- `cursor-refresh-token`

#### 3) Legacy Cursor CLI auth file

The file is `$XDG_CONFIG_HOME/cursor/auth.json` when `XDG_CONFIG_HOME` is set, and `~/.config/cursor/auth.json` otherwise. OpenUsage reads only `accessToken`. It does not refresh this token or write the file. The CLI renews its own session when you use it. An access token whose JWT `exp` is already in the past is skipped, and OpenUsage tries the next source.

The macOS legacy CLI uses global keychain services, so only one legacy CLI account is possible there.

To initialize CLI auth:

```bash
agent login
```

#### 4) Grok Build 2.x home (read only)

After the legacy CLI file, OpenUsage reads a Cursor sign-in from a Grok home `auth.json`. An entry is usable when its key starts with `cursor::`, or its `oidc_issuer` is `https://cursor.com`, and it has no xAI marker (a key starting with `https://auth.x.ai::`, or `oidc_issuer` `https://auth.x.ai`). Its `key` must be a non-empty string that is not expired. That `key` is sent as the bearer token. An entry with an xAI marker is ignored even when the other marker says Cursor.

Homes are tried in this order, and the first usable entry wins: `OPENUSAGE_CURSOR_GROK_HOME`, `GROK_HOME`, `~/.grok`, then each other `~/.grok*` directory from the home directory, in name order. The same path is not read twice. OpenUsage does not refresh this token and does not write the file. The Grok Build 2.x CLI owns that refresh.

### Multi-account homes (WebUI)

Settings → Provider Accounts can track more than one Cursor config. Detect lists each `~/.config/Cursor` or macOS Application Support config that has a `state.vscdb` file; it does not check that the file holds a readable sign-in. It does not list Grok homes as extra Cursor accounts, because the default chain already reads them. A desktop config root is resolved to its real path, and a root whose real path equals one already listed is left out.

A pinned home reads one source only.

- `OPENUSAGE_CURSOR_CONFIG_DIR` or `OPENUSAGE_CURSOR_STATE_DB`: that desktop database only. The keychain, the legacy CLI file, and Grok homes are not read.
- `OPENUSAGE_CURSOR_GROK_HOME`: that Grok home's `auth.json` only. SQLite, the keychain, the legacy CLI file, and other Grok homes are not read.
- `OPENUSAGE_CURSOR_CLI_CONFIG_DIR`: `<that directory>/auth.json` only, as a legacy CLI file. SQLite, the keychain, and Grok homes are not read.

For a Settings account, the server chooses the variable from the home (`packages/providers/src/account-detect.ts`). A home with `bin/agent-host`, or an `auth.json` entry the Cursor plugin accepts (key prefix `cursor::` or `oidc_issuer` `https://cursor.com`, and no xAI marker), sets `OPENUSAGE_CURSOR_GROK_HOME`. A home whose `auth.json` has a string `accessToken` and no `User/globalStorage/state.vscdb` sets `OPENUSAGE_CURSOR_CLI_CONFIG_DIR`. Any other home sets `OPENUSAGE_CURSOR_CONFIG_DIR`. Each choice removes `OPENUSAGE_CURSOR_CONFIG_DIR`, `OPENUSAGE_CURSOR_CLI_CONFIG_DIR`, `OPENUSAGE_CURSOR_GROK_HOME`, and `OPENUSAGE_CURSOR_STATE_DB`, then sets the one variable for that home. A pinned desktop home whose database is encrypted cannot be read.

### Token Refresh

Access tokens are short-lived JWTs. The app refreshes before each request if expired, then persists the new access token back to the same source it was loaded from (SQLite or keychain). Tokens from the legacy CLI auth file and from a Grok home are never refreshed or written.

```
POST https://api2.cursor.sh/oauth/token
Content-Type: application/json
```

```json
{
  "grant_type": "refresh_token",
  "client_id": "KbZUR41cY7W6zRSdpSUJ7I7mLYBKOCmB",
  "refresh_token": "<refresh_token>"
}
```

**Success:**

```json
{
  "access_token": "<new_jwt>",
  "id_token": "<id_token>",
  "shouldLogout": false
}
```

**Invalid/expired token:**

```json
{
  "access_token": "",
  "id_token": "",
  "shouldLogout": true
}
```

When `shouldLogout` is `true`, the refresh token is invalid and the user must re-authenticate via Cursor.

### Session Cookie (for `cursor.com` endpoints)

Some web endpoints (for example `/api/auth/stripe` and enterprise `/api/usage`) use a session cookie instead of bearer auth:

```
WorkosCursorSessionToken=<userId>%3A%3A<access_token>
```

`userId` is derived from JWT `sub` (e.g. `google-oauth2|user_abc` -> `user_abc`).
