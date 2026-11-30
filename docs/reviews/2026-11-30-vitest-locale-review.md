# Triple review: vitest locale failures (pull request 77)

Branch `fix/vitest-locale`. Fix log: `docs/fix-logs/2026-11-30-vitest-locale-fix-log.md`.

Lanes (orchestrator: Claude Code): 1 Grok Build `grok-4.7` xhigh; 2 AGY `gemini-4-neon-high` high;
3 Codex `gpt-6.2-sol` high, read-only sandbox.

## Round 1 — `main..6085c37` (`LC_ALL=en_US.UTF-8` in the three vitest scripts)

| Lane | Verdict |
| --- | --- |
| 1 Grok | APPROVE, no findings |
| 2 Neon | No review: `RESOURCE_EXHAUSTED (429)`, individual quota reached, reset in 67 h 34 min (`agy.stderr`). |
| 3 Sol | REQUEST_CHANGES, 1 MEDIUM |

| ID | Lanes | Severity | Finding | Verified | Decision |
| --- | --- | --- | --- | --- | --- |
| V1 | Sol | MEDIUM | The two tests still hard-code en-US amounts (`allowance-page.vitest.tsx:285`, `:291`, `:379`, `:380`). A direct Vitest run, such as `bunx vitest run` named in `docs/plans/2026-11-08-allowance-monthly-summary.md:147`, bypasses the script setting and fails on a `zh_TW` host. | Confirmed. The same file builds its other money expectations with `formatMoney` (lines 93, 96, 118). | Repair: the two tests build their expected amounts with `formatApiMoney`, and the script setting is removed. |

Lane 1 argued that deriving the expectation from the formatter stops checking the currency glyph.
Not adopted: the glyph comes from `Intl.NumberFormat` and the runtime locale, not from code in this
repository, and the file's other money assertions already follow the formatter.

Transcripts: `openusage_webui-artifacts/reviews/vitest-locale-triple-r1/`.
