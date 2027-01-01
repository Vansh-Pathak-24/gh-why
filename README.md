# gh-why

[![CI](https://github.com/Vansh-Pathak-24/gh-why/actions/workflows/ci.yml/badge.svg)](https://github.com/Vansh-Pathak-24/gh-why/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D18-339933.svg)](package.json)

Figure out why a GitHub Actions run failed and get the exact local command to reproduce just that step — without Docker.

![gh-why terminal demo](assets/demo.svg)

## Why not `act` or `gh run view --log-failed`?

| Tool | Needs Docker | Isolates root cause | Checks CI vs local versions | Local repro command | Agent-ready JSON |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `gh-why` | No | Yes | Yes | Yes (`--run`) | Yes (`--json`) |
| `gh run view --log-failed` | No | No (raw log dump) | No | No | No |
| `act` | Yes | No | N/A | Full workflow | No |

Most of the time you don't want to boot a container and re-run 10 steps. You just want the real error line (not `Process completed with exit code 1`), what differs between CI and your machine, and the exact command that failed.

## Installation

Run directly with `npx`:

```bash
npx gh-why
```

Install globally:

```bash
npm install -g gh-why
```

Or run from source:

```bash
git clone https://github.com/Vansh-Pathak-24/gh-why.git
cd gh-why
npm install
npm run build
node dist/index.js --help
```

Requires Node.js >= 18.

## Usage

Inside any GitHub repo, `gh-why` picks up your `origin` remote and current branch automatically:

```bash
gh-why
```

You can also pass a target directly:

```bash
gh-why https://github.com/owner/repo/actions/runs/123456789
gh-why https://github.com/owner/repo/actions/runs/123456789/job/987654321
gh-why https://github.com/owner/repo/pull/42
gh-why 123456789 --repo owner/repo
```

Run the extracted failing step locally:

```bash
gh-why --run
```

Pick a specific failed matrix job or adjust log context length:

```bash
gh-why --job "ubuntu-latest, 22" --lines 40
```

Skip local version checks:

```bash
gh-why --no-env
```

### Flags

| Flag | Description |
| :--- | :--- |
| `-r, --repo <owner/repo>` | Override repository slug |
| `-b, --branch <name>` | Branch to check when finding the latest failed run |
| `-j, --job <name>` | Pick a specific failed job by name substring |
| `-n, --lines <count>` | Max log context lines to display (default: `25`) |
| `--run` | Execute the generated local repro commands |
| `--json` | Output structured JSON report |
| `--no-env` | Skip local environment version checks |
| `-v, --version` | Print version |
| `-h, --help` | Show help |

## Using with AI coding agents

Instead of dumping thousands of lines of raw CI logs into context, pass `--json`:

```bash
gh-why --json
```

The output contains:

- `repository`, `run`, `job` — metadata for the failing run and job
- `diagnosis` — `category`, `summary`, `exitCode`, `failingStepName`, `rootCauseLines`, `contextLines`, `hints`
- `envMismatches` — OS, runtime version, and missing secret key differences with severity (`high`, `medium`, `low`)
- `repro` — `workingDirectory`, `env`, `commands`, `shellScript`, `warnings`, `canRunAutomatically`
- `warnings` — notes about multiple failed jobs, missing logs, or earlier run attempts

## Supported ecosystems

Out-of-the-box error classification and extraction for:

- TypeScript (`tsc`)
- Node tests (Vitest, Jest, module resolution errors)
- Python (`pytest`, `ImportError`, `ModuleNotFoundError`)
- Java (Maven, Gradle)
- Rust (`cargo test`, `rustc` errors)
- Go (`go test`)
- Linters and formatters (ESLint, Prettier, Ruff, Flake8, Mypy)
- Permissions, auth, missing env/secrets, and OOM/timeouts
- Generic fallback for any other shell step

Workflow runtime version checks currently cover `actions/setup-node`, `actions/setup-python`, `actions/setup-java`, `actions/setup-go`, `dtolnay/rust-toolchain`, `oven-sh/setup-bun`, and `pnpm/action-setup`.

## Authentication

`gh-why` checks auth in this order:

1. `GITHUB_TOKEN`
2. `GH_TOKEN`
3. `gh auth token` (if GitHub CLI is installed and logged in)

Public repos work without auth within GitHub's anonymous rate limits. Private repos require a token with `actions:read` / `repo` scope.

## Privacy

When checking secrets referenced in workflow YAML, `gh-why` only checks whether the key name exists in `process.env`, `.env`, or `.env.local`. It never reads or prints secret values.

## Measured on 200 real failed CI runs

Tested against 200 real failed GitHub Actions runs across 15 public repos (`scipy`, `astropy`, `apache/fineract`, `fossasia/visdom`, `accordproject/apap`, `vitejs/vite`, `BurntSushi/ripgrep`, `colinhacks/zod`, and more):

- Specific failure classification improved from **52.5% (105/200)** → **64.0% (128/200)** after fixing the top failure modes found in the baseline run.
- Exit codes extracted on **83.5% (167/200)** of runs.
- Non-empty root-cause lines surfaced on **100% (200/200)** of runs.

Full breakdown, methodology, and where it still falls back to `generic`: [BENCHMARK.md](BENCHMARK.md).

## Development

```bash
npm install
npm run typecheck
npm test
npm run build
```

See [CONTRIBUTING.md](CONTRIBUTING.md) if you want to add new error matchers, setup action parsers, or bug fixes.

## License

[MIT](LICENSE)
