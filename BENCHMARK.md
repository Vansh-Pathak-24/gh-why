# Benchmark: 200 real failed GitHub Actions runs

I ran `gh-why` against **200 real failed public GitHub Actions runs** across 15 repositories covering Python, TypeScript/Node, Java, Rust, Go, and mixed CI setups, cached the logs locally, inspected where `gh-why` fell back to `generic` or surfaced noisy lines, and fixed the biggest failure modes.

To reproduce (uses `eval/.cache/` so re-runs after code changes make zero extra API calls):

```bash
npm run build
node eval/run-eval.mjs results.json
```

## Before vs After

| Metric | v0.1.0 (before) | v0.2.0 (after) | Change |
| :--- | :---: | :---: | :---: |
| Real failed runs evaluated | 200 | 200 | — |
| Classified into specific category | 105 / 200 (52.5%) | **128 / 200 (64.0%)** | **+23 runs (+11.5%)** |
| Generic fallback | 95 / 200 (47.5%) | **72 / 200 (36.0%)** | **-23 runs (-11.5%)** |
| Exit code extracted | 167 / 200 (83.5%) | 167 / 200 (83.5%) | — |
| Non-empty root-cause lines | 200 / 200 (100%) | 200 / 200 (100%) | — |

## Category breakdown (after)

| Category | Count | Share |
| :--- | :---: | :---: |
| `generic` | 72 | 36.0% |
| `python-pytest` | 43 | 21.5% |
| `permission-auth` | 24 | 12.0% |
| `node-test` | 16 | 8.0% |
| `oom-timeout` | 13 | 6.5% |
| `pr-policy` | 12 | 6.0% |
| `rust-cargo` | 7 | 3.5% |
| `java-build` | 6 | 3.0% |
| `lint-format` | 5 | 2.5% |
| `typescript` | 2 | 1.0% |

## Biggest bugs found in the baseline run

1. **GitHub Actions cleanup and marker noise leaking into `rootCauseLines`:**
   Logs contained lines like `##[end-action ...]`, `[command]/usr/bin/git config ... http.extraheader`, and `Removing includeIf entries` right near the end of failing jobs, which drowned out actual errors. Added explicit noise filters and skipped `Post ` / `Complete job` / `Stop containers` sections during fallback selection.
2. **PR policy & compliance checks falling into `generic`:**
   Many real CI failures are not code crashes — they are title format checks, DCO sign-off checks, REUSE license checks, changelog checks, or Jira status checks. Added a `pr-policy` category with accurate hints.
3. **Playwright / Jest / `cibuildwheel` / sharded Java failures missed:**
   - Added `Error: expect(...)` and `Error: page.evaluate:` to `node-test`.
   - Added `cibuildwheel` pytest failures to `python-pytest`.
   - Added sharded `worker-N-M FAILED:` patterns to `java-build`.
   - Added `PHP Fatal error:` and `fatal: ambiguous argument` to `lint-format`.

## Where `gh-why` still falls back to `generic` (72 / 200)

| Failing step bucket | Count |
| :--- | :---: |
| `other` (custom scripts, Dependabot, repo-specific checks) | 25 |
| `lint/check` (custom commit-lint/DCO actions with terse output) | 15 |
| `automation/meta` (bot/labeler/PR comment steps) | 11 |
| `tests` (custom test runners / wrapper steps) | 9 |
| `install/setup` | 5 |
| `build` | 3 |
| `java/gradle-maven` | 2 |
| `python/test-build` | 1 |
| `rust/cargo` | 1 |

## Repos sampled

`fossasia/visdom` (18), `accordproject/apap` (18), `apache/fineract` (18), `AOSSIE-Org/SkillBot` (18), `vitejs/vite` (18), `BurntSushi/ripgrep` (18), `AOSSIE-Org/Gitcord-GithubDiscordBot` (15), `mesa/mesa` (14), `colinhacks/zod` (14), `astropy/astropy` (13), `processing/p5.js` (13), `scipy/scipy` (12), `fossology/fossology` (9), `cli/cli` (1), `astral-sh/ruff` (1).

Raw outputs live in [`eval/results-before.json`](eval/results-before.json) and [`eval/results-after.json`](eval/results-after.json). Logs larger than 4 MB and runs without downloadable logs (expired or cancelled-only) were skipped during collection.
