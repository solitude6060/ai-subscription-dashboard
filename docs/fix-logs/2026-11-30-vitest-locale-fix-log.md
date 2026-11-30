# Fix log: vitest locale failures

Review: `docs/reviews/2026-11-30-vitest-locale-review.md`. Pull request 77.

## Problem

On a Mac with the host locale `zh_TW.UTF-8`, `bun run test` failed 2 of 1403 tests in
`apps/web/src/pages/allowance-page.vitest.tsx`. `formatApiMoney` (`apps/web/src/lib/format.ts`)
uses `Intl.NumberFormat(undefined, { style: "currency", currency: "USD" })` and prints `US$4.00`
under `zh-TW`; the tests expected `$4.00`. CI runs under an English locale.

| Run | Result |
| --- | --- |
| Host locale `zh_TW.UTF-8` | 2 failed, 1401 passed |
| `TZ=UTC` only | 2 failed |
| `LC_ALL=en_US.UTF-8` only | 1403 passed |

## Repairs

| Commit | Change | Outcome |
| --- | --- | --- |
| `6085c37` | `LC_ALL=en_US.UTF-8` in the three vitest scripts | Replaced after round 1 (V1): a direct Vitest run bypasses the scripts. |
| `cf63bae` | Revert of `6085c37` | Reproduces the 2 failures under `zh_TW`. |
| (this branch) | The two tests build expected amounts with `formatApiMoney`, as the file already does with `formatMoney` | See verification. |

Files: `apps/web/src/pages/allowance-page.vitest.tsx` only. Product formatting is unchanged.

## Verification (macOS 27.2, 2026-11-30)

| Run | Result |
| --- | --- |
| `bun run test`, host locale `zh_TW.UTF-8` | 1403 passed |
| `LC_ALL=en_US.UTF-8 bun run test` | 1403 passed |
| `bun x vitest run apps/web/src/pages/allowance-page.vitest.tsx`, host locale | 9 passed |
| `bun run build` | passes |

## Observation, not repaired

Under `LC_ALL=de_DE.UTF-8`, 6 tests fail in 3 files (`allowance-page`, `allowance-summary`,
`sessions-page`), the same count on `main` at `e526a8f` and on this branch. The German currency
format separates the amount and `$` with U+00A0; Testing Library normalises whitespace in the
rendered text and compares it with the expected string unchanged. No host used for this project
runs that locale (Mac `zh_TW.UTF-8`, `ma` `en_US.UTF-8`, CI English). Follow-up if needed.
