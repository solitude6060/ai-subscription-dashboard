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

## Round 2 — `main..0b9656d`

Lane 2 substitute: AGY was still out of quota, so the registry's unused-family substitute ran,
Claude Code `claude-opus-5-5` high with `--advisor claude-opus-5-5`, tools Read, Grep and Glob, the
diff included in the prompt. The orchestrator in this round was also `claude-opus-5-5`, in a
separate context.

| Lane | Verdict |
| --- | --- |
| 1 Grok | APPROVE, no findings |
| 2 Opus (substitute for Neon) | APPROVE, 1 LOW |
| 3 Sol | APPROVE, 1 LOW |

| ID | Lanes | Severity | Finding | Decision |
| --- | --- | --- | --- | --- |
| V2 | Opus | LOW | The fix log names the repair commit as "(this branch)". | Repaired: `f59ba50`. Records only. |
| V3 | Sol | LOW | The completed-cycle amounts are counted without tying them to the `API Dollars` field, and the billing actual and projected amounts are matched separately, so renaming that field or swapping the two lines would still pass (`allowance-page.vitest.tsx:285`, `:383`). | Deferred: present on `main` before this change; this pull request changes only how the expected amount is formatted. Follow-up. |

Reviewed code: `0b9656d`. Later commits change records only.
Transcripts: `openusage_webui-artifacts/reviews/vitest-locale-triple-r2/`.
