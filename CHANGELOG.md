# Changelog

## 0.2.0 - 2027-01-01

- Added `eval/run-eval.mjs` and evaluated `gh-why` on 200 real failed GitHub Actions runs across 15 public repos (results in `BENCHMARK.md`).
- Filtered GitHub Actions post-job cleanup and marker noise (`[command]`, `http.extraheader`, `Removing includeIf entries`, `##[end-action]`) out of root-cause lines.
- Added `pr-policy` classification for PR title, DCO sign-off, REUSE/SPDX compliance, changelog, and status checks.
- Expanded matchers for Playwright/Jest (`Error: expect(...)`, `Error: page.evaluate:`), `cibuildwheel` pytest failures, sharded Java `worker-N-M FAILED:` output, and PHP fatal errors.
- Specific classification rate improved from `52.5%` (105/200) to `64.0%` (128/200).
- Normalized `package.json` `bin` path to `dist/index.js` to remove the npm publish warning.

## 0.1.0 - 2026-12-31

- Initial release of `gh-why`.
- Parses run URLs, job URLs, PR URLs, numeric run IDs, or auto-detects the latest failed run on the current branch.
- Strips GitHub Actions timestamps/ANSI codes and classifies failures across TypeScript, Node, Python, Java, Rust, Go, lint/format, permissions, missing env/secrets, and OOM/timeouts.
- Compares CI runner OS, tool versions, and referenced secrets against the local machine without printing secret values.
- Builds and optionally runs (`--run`) a local reproduction script without Docker.
- Supports `--json` output for scripting and AI coding agents.
