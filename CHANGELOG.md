# Changelog

## 0.1.0 - 2026-12-31

- Initial release of `gh-why`.
- Parses run URLs, job URLs, PR URLs, numeric run IDs, or auto-detects the latest failed run on the current branch.
- Strips GitHub Actions timestamps/ANSI codes and classifies failures across TypeScript, Node, Python, Java, Rust, Go, lint/format, permissions, missing env/secrets, and OOM/timeouts.
- Compares CI runner OS, tool versions, and referenced secrets against the local machine without printing secret values.
- Builds and optionally runs (`--run`) a local reproduction script without Docker.
- Supports `--json` output for scripting and AI coding agents.
