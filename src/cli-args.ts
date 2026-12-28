import type { CliOptions } from "./types.js";

export function parseCliArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    run: false,
    json: false,
    noEnv: false,
    lines: 25,
    help: false,
    version: false
  };

  const positionals: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === "-h" || arg === "--help") {
      options.help = true;
      continue;
    }
    if (arg === "-v" || arg === "--version") {
      options.version = true;
      continue;
    }
    if (arg === "--run") {
      options.run = true;
      continue;
    }
    if (arg === "--json") {
      options.json = true;
      continue;
    }
    if (arg === "--no-env") {
      options.noEnv = true;
      continue;
    }
    if (arg === "--repo" || arg === "-r") {
      const value = argv[++i];
      if (!value) {
        throw new Error(`Missing value for ${arg}.`);
      }
      options.repo = value;
      continue;
    }
    if (arg.startsWith("--repo=")) {
      options.repo = arg.slice("--repo=".length);
      continue;
    }
    if (arg === "--branch" || arg === "-b") {
      const value = argv[++i];
      if (!value) {
        throw new Error(`Missing value for ${arg}.`);
      }
      options.branch = value;
      continue;
    }
    if (arg.startsWith("--branch=")) {
      options.branch = arg.slice("--branch=".length);
      continue;
    }
    if (arg === "--job" || arg === "-j") {
      const value = argv[++i];
      if (!value) {
        throw new Error(`Missing value for ${arg}.`);
      }
      options.job = value;
      continue;
    }
    if (arg.startsWith("--job=")) {
      options.job = arg.slice("--job=".length);
      continue;
    }
    if (arg === "--lines" || arg === "-n") {
      const raw = argv[++i];
      const parsed = Number(raw);
      if (!raw || !Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid value "${raw ?? ""}" for ${arg}. Expected a positive integer.`);
      }
      options.lines = parsed;
      continue;
    }
    if (arg.startsWith("--lines=")) {
      const raw = arg.slice("--lines=".length);
      const parsed = Number(raw);
      if (!raw || !Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid value "${raw}" for --lines. Expected a positive integer.`);
      }
      options.lines = parsed;
      continue;
    }
    if (arg.startsWith("-")) {
      throw new Error(`Unknown flag "${arg}". Run \`gh-why --help\` for usage.`);
    }

    positionals.push(arg);
  }

  if (positionals.length > 1) {
    throw new Error(`Expected at most one target argument, got ${positionals.length}.`);
  }
  options.target = positionals[0];

  return options;
}

export function getHelpText(): string {
  return [
    "gh-why - explain failed GitHub Actions runs and reproduce them locally",
    "",
    "Usage:",
    "  gh-why [run-url | job-url | pr-url | run-id] [options]",
    "",
    "Options:",
    "  -r, --repo <owner/repo>   Override repository slug",
    "  -b, --branch <name>       Branch to check when finding the latest failed run",
    "  -j, --job <name>          Pick a specific failed job by name substring",
    "  -n, --lines <count>       Max log context lines to display (default: 25)",
    "      --run                 Execute the generated local repro commands",
    "      --json                Output structured JSON report (for scripts/agents)",
    "      --no-env              Skip local environment version checks",
    "  -v, --version             Print version",
    "  -h, --help                Show help",
    "",
    "Auth:",
    "  Uses GITHUB_TOKEN, GH_TOKEN, or `gh auth token` if available.",
    "  Public repos work without auth within GitHub rate limits."
  ].join("\n");
}
