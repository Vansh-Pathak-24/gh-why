import type { FailureCategory, FailureDiagnosis, WorkflowJob } from "./types.js";

const TIMESTAMP_PREFIX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\s?/;
const ANSI_PATTERN = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const EXIT_CODE_PATTERN = /Process completed with exit code (\d+)/i;

interface LogSection {
  title: string;
  lines: string[];
}

interface PatternMatcher {
  category: FailureCategory;
  patterns: RegExp[];
  hints: string[];
}

const MATCHERS: PatternMatcher[] = [
  {
    category: "oom-timeout",
    patterns: [
      /JavaScript heap out of memory/i,
      /MemoryError\b/,
      /out of memory/i,
      /SIGKILL|exit code 137\b/i,
      /The operation was canceled|exceeded the maximum execution time/i
    ],
    hints: [
      "Runner hit a memory or timeout limit. Try increasing heap/memory limits or running only the failing test subset locally."
    ]
  },
  {
    category: "permission-auth",
    patterns: [
      /Resource not accessible by integration/i,
      /Permission denied\b/i,
      /EACCES\b/,
      /401 Unauthorized|403 Forbidden/i,
      /Invalid username or token|Authentication failed/i,
      /Bad credentials/i
    ],
    hints: [
      "Check workflow `permissions:` block and verify required tokens/secrets are configured for this branch or fork PR."
    ]
  },
  {
    category: "missing-env",
    patterns: [
      /Environment variable .* (?:is not set|not found|required|missing)/i,
      /Missing required (?:env|secret|environment variable)/i,
      /KeyError:\s*['"][A-Z0-9_]+['"]/,
      /secret .* is not defined/i
    ],
    hints: [
      "A required environment variable or secret is missing. Fork PRs do not receive repository secrets automatically."
    ]
  },
  {
    category: "typescript",
    patterns: [
      /error TS\d+:/,
      /TS\d+:\s+/
    ],
    hints: [
      "Run `npx tsc --noEmit` locally to reproduce the exact type errors."
    ]
  },
  {
    category: "python-pytest",
    patterns: [
      /^FAILED\s+.+::/,
      /^E\s+(?:AssertionError|TypeError|ValueError|ImportError|ModuleNotFoundError|AttributeError|RuntimeError|KeyError)/,
      /^ModuleNotFoundError:/,
      /={3,}\s*FAILURES\s*={3,}/,
      /pytest.*error/i,
      /cibuildwheel:.*(?:pytest|failed with code)/i
    ],
    hints: [
      "Run only the failing test node ID with `pytest <path::test_name> -vv` to debug faster."
    ]
  },
  {
    category: "rust-cargo",
    patterns: [
      /^error\[E\d+\]:/,
      /^test\s+\S+\s+\.\.\.\s+FAILED/,
      /^error:\s+could not compile/
    ],
    hints: [
      "Check `rustc --version` matches CI and run the failing crate or test target with `cargo test`."
    ]
  },
  {
    category: "go-test",
    patterns: [
      /^---\s+FAIL:\s+\S+/,
      /^FAIL\s+\S+\s+[\d.]+s/,
      /undefined:\s+\w+/
    ],
    hints: [
      "Run `go test -v -run <TestName> ./...` locally to isolate the failing test."
    ]
  },
  {
    category: "java-build",
    patterns: [
      /^\[ERROR\]\s+/,
      /BUILD FAILURE\b/,
      /FAILURE:\s+Build failed with an exception/,
      /Execution failed for task\b/,
      /Compilation failure\b/,
      /worker-\d+-\d+\s+FAILED:/i
    ],
    hints: [
      "Verify your local JDK version matches the workflow and re-run with `--stacktrace` (Gradle) or `-e` (Maven) if needed."
    ]
  },
  {
    category: "node-test",
    patterns: [
      /^\s*FAIL\s+\S+/,
      /AssertionError\b/,
      /ERR_MODULE_NOT_FOUND/,
      /Cannot find module\b/,
      /×\s+.+/,
      /Test Files\s+\d+\s+failed/,
      /Tests:\s+\d+\s+failed/,
      /Error:\s+expect\([^)]*\)/,
      /Error:\s+page\.evaluate:/i
    ],
    hints: [
      "Compare your Node.js version and lockfile state (`npm ci` / `pnpm install --frozen-lockfile`) against CI."
    ]
  },
  {
    category: "lint-format",
    patterns: [
      /eslint/i,
      /prettier/i,
      /ruff\s+check|ruff\s+format/i,
      /flake8|mypy\b/i,
      /would reformat\b/i,
      /Formatting differences found/i,
      /PHP Fatal error:/i,
      /fatal: ambiguous argument/i
    ],
    hints: [
      "Run the linter/formatter check locally (or its auto-fix flag) before pushing."
    ]
  },
  {
    category: "pr-policy",
    patterns: [
      /PR quality checks? failed/i,
      /PR title\s+'.*'\s+is invalid/i,
      /DCO\s+check|Signed-off-by|missing\s+DCO/i,
      /REUSE Compliance|SPDX-License-Identifier/i,
      /has status '.*'\.\s*Expected/i,
      /commit message.*invalid|conventional commit/i,
      /changelog.*(?:missing|required|newsfragment)/i
    ],
    hints: [
      "This is a PR metadata or compliance check (title format, DCO sign-off, license headers, or PR description) rather than a code failure."
    ]
  }
];

const NOISE_PATTERNS: RegExp[] = [
  /^shell:\s+/,
  /^env:\s*$/,
  /^\s*[A-Z_][A-Z0-9_]*:\s*/,
  /^##\[group\]/,
  /^##\[endgroup\]/,
  /^##\[command\]/,
  /^##\[start-action\b/,
  /^##\[end-action\b/,
  /^\[command\]/,
  /^http\.https:\/\/github\.com\/\.extraheader/,
  /^Removing includeIf entries/,
  /^Post job cleanup/i,
  /^Cleaning up orphan processes/i,
  /^Download action repository/i,
  /^Prepare workflow directory/i,
  /^Set up job/i
];

export function stripLogLine(raw: string): string {
  return raw
    .replace(/\r$/, "")
    .replace(TIMESTAMP_PREFIX, "")
    .replace(ANSI_PATTERN, "");
}

function splitSections(rawLines: string[]): LogSection[] {
  const sections: LogSection[] = [];
  let current: LogSection = { title: "job", lines: [] };

  for (const raw of rawLines) {
    const line = stripLogLine(raw);
    if (line.startsWith("##[group]")) {
      if (current.lines.length > 0) {
        sections.push(current);
      }
      const title = line.slice("##[group]".length).trim();
      current = { title, lines: [] };
      continue;
    }
    if (line.startsWith("##[endgroup]")) {
      if (current.lines.length > 0) {
        sections.push(current);
      }
      current = { title: "job", lines: [] };
      continue;
    }
    current.lines.push(line);
  }

  if (current.lines.length > 0) {
    sections.push(current);
  }
  return sections;
}

function isErrorAnnotation(line: string): boolean {
  return line.startsWith("##[error]");
}

function cleanAnnotation(line: string): string {
  if (line.startsWith("##[error]")) {
    return line.slice("##[error]".length).trim();
  }
  return line.trim();
}

function findFailingSection(sections: LogSection[], failingStepName: string): LogSection {
  const normalizedStep = failingStepName.trim().toLowerCase();

  for (let i = sections.length - 1; i >= 0; i--) {
    const section = sections[i];
    const isCleanup = /^post\s+|complete job|stop containers/i.test(section.title);
    if (!isCleanup && section.lines.some((line) => isErrorAnnotation(line) && EXIT_CODE_PATTERN.test(line))) {
      return section;
    }
  }

  for (let i = sections.length - 1; i >= 0; i--) {
    const section = sections[i];
    if (section.title.toLowerCase().includes(normalizedStep) && section.lines.length > 0) {
      const next = sections[i + 1];
      if (next && next.title === "job" && filterNoise(next.lines).length > 0) {
        return next;
      }
      return section;
    }
  }

  for (let i = sections.length - 1; i >= 0; i--) {
    const section = sections[i];
    const isCleanup = /^post\s+|complete job|stop containers/i.test(section.title);
    if (!isCleanup && section.lines.some((line) => isErrorAnnotation(line))) {
      return section;
    }
  }

  const allLines = sections
    .filter((section) => !/^post\s+|complete job|stop containers/i.test(section.title))
    .flatMap((section) => section.lines);
  return { title: failingStepName, lines: allLines.length > 0 ? allLines : sections.flatMap((s) => s.lines) };
}

function filterNoise(lines: string[]): string[] {
  const filtered: string[] = [];
  let inEnvBlock = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "env:") {
      inEnvBlock = true;
      continue;
    }
    if (inEnvBlock) {
      if (/^[A-Z_][A-Z0-9_]*:/.test(trimmed) || trimmed === "") {
        continue;
      }
      inEnvBlock = false;
    }
    if (trimmed === "") {
      continue;
    }
    if (isErrorAnnotation(line)) {
      filtered.push(cleanAnnotation(line));
      continue;
    }
    if (NOISE_PATTERNS.some((pattern) => pattern.test(line))) {
      continue;
    }
    filtered.push(line.trimEnd());
  }

  return filtered;
}

function extractExitCode(lines: string[]): number | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = lines[i].match(EXIT_CODE_PATTERN);
    if (match) {
      return Number(match[1]);
    }
  }
  return null;
}

function detectCategory(lines: string[]): {
  category: FailureCategory;
  rootCauseLines: string[];
  hints: string[];
} {
  for (const matcher of MATCHERS) {
    const matched = lines.filter((line) => {
      if (EXIT_CODE_PATTERN.test(line)) {
        return false;
      }
      return matcher.patterns.some((pattern) => pattern.test(line));
    });
    if (matched.length > 0) {
      return {
        category: matcher.category,
        rootCauseLines: Array.from(new Set(matched.map((line) => line.trim()))).slice(0, 8),
        hints: matcher.hints
      };
    }
  }

  const fallbackErrors = lines.filter(
    (line) =>
      !EXIT_CODE_PATTERN.test(line) &&
      /\b(error|failed|failure|exception|traceback|fatal|not found|command not found|syntaxerror|typeerror)\b/i.test(line)
  );

  if (fallbackErrors.length > 0) {
    return {
      category: "generic",
      rootCauseLines: Array.from(new Set(fallbackErrors.map((line) => line.trim()))).slice(0, 8),
      hints: ["Inspect the context lines below and re-run the failing command locally."]
    };
  }

  const nonExitLines = lines.filter((line) => !EXIT_CODE_PATTERN.test(line));
  return {
    category: "generic",
    rootCauseLines: nonExitLines.slice(-5).map((line) => line.trim()),
    hints: ["No known error signature matched. Showing the final lines from the failing step."]
  };
}

function buildContextLines(lines: string[], rootCauseLines: string[], maxLines: number): string[] {
  const nonExit = lines.filter((line) => !EXIT_CODE_PATTERN.test(line));
  if (nonExit.length <= maxLines) {
    return nonExit;
  }

  if (rootCauseLines.length > 0) {
    const firstIdx = nonExit.findIndex((line) => line.trim() === rootCauseLines[0].trim());
    if (firstIdx !== -1) {
      const start = Math.max(0, firstIdx - 3);
      const end = Math.min(nonExit.length, start + maxLines);
      return nonExit.slice(start, end);
    }
  }

  return nonExit.slice(-maxLines);
}

function buildSummary(category: FailureCategory, rootCauseLines: string[], exitCode: number | null, stepName: string): string {
  const lead = rootCauseLines[0]?.trim();
  if (lead) {
    const clipped = lead.length > 120 ? `${lead.slice(0, 117)}...` : lead;
    if (category === "generic") {
      return clipped;
    }
    return `[${category}] ${clipped}`;
  }
  if (exitCode !== null) {
    return `Step "${stepName}" exited with code ${exitCode}.`;
  }
  return `Step "${stepName}" failed.`;
}

export function analyzeJobLogs(
  rawLog: string,
  job: WorkflowJob,
  maxLines = 25
): FailureDiagnosis {
  const failedStep =
    job.steps.find((step) => step.conclusion === "failure" || step.conclusion === "timed_out") ??
    job.steps[job.steps.length - 1];
  const failingStepName = failedStep?.name ?? job.name;

  const rawLines = rawLog.split("\n");
  const allCleanedLines = rawLines.map(stripLogLine);
  const exitCode = extractExitCode(allCleanedLines);

  const sections = splitSections(rawLines);
  const section = findFailingSection(sections, failingStepName);
  const candidateLines = filterNoise(section.lines);
  const finalLines = candidateLines.length > 0 ? candidateLines : filterNoise(allCleanedLines);

  const { category, rootCauseLines, hints } = detectCategory(finalLines);
  const contextLines = buildContextLines(finalLines, rootCauseLines, Math.max(5, maxLines));
  const summary = buildSummary(category, rootCauseLines, exitCode, failingStepName);

  return {
    category,
    summary,
    exitCode,
    failingStepName,
    rootCauseLines,
    contextLines,
    hints
  };
}
