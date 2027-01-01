import { describe, expect, it } from "vitest";
import { analyzeJobLogs, stripLogLine } from "../src/log-analyzer.js";
import type { WorkflowJob } from "../src/types.js";

function makeJob(stepName: string): WorkflowJob {
  return {
    id: 1,
    runId: 10,
    name: "ci",
    status: "completed",
    conclusion: "failure",
    htmlUrl: "https://github.com/acme/repo/actions/runs/10/job/1",
    runnerName: "runner-1",
    runnerOs: "Linux",
    labels: ["ubuntu-latest"],
    startedAt: null,
    completedAt: null,
    steps: [{ name: stepName, status: "completed", conclusion: "failure", number: 3, startedAt: null, completedAt: null }]
  };
}

describe("stripLogLine", () => {
  it("removes ISO timestamps and ANSI codes", () => {
    const input = "2026-12-29T10:15:30.1234567Z \u001b[31merror TS2322:\u001b[0m Type mismatch\r";
    expect(stripLogLine(input)).toBe("error TS2322: Type mismatch");
  });
});

describe("analyzeJobLogs", () => {
  it("detects TypeScript compiler errors and exit code", () => {
    const log = [
      "2026-12-29T10:00:00Z ##[group]Run npm run typecheck",
      "2026-12-29T10:00:01Z > tsc --noEmit",
      "2026-12-29T10:00:01Z shell: /usr/bin/bash -e {0}",
      "2026-12-29T10:00:02Z src/index.ts(14,7): error TS2322: Type 'string' is not assignable to type 'number'.",
      "2026-12-29T10:00:02Z ##[error]Process completed with exit code 2.",
      "2026-12-29T10:00:02Z ##[endgroup]"
    ].join("\n");

    const diagnosis = analyzeJobLogs(log, makeJob("Run npm run typecheck"));
    expect(diagnosis.category).toBe("typescript");
    expect(diagnosis.exitCode).toBe(2);
    expect(diagnosis.rootCauseLines[0]).toContain("error TS2322:");
  });

  it("detects pytest failures", () => {
    const log = [
      "2026-12-29T10:00:00Z ##[group]Run pytest",
      "2026-12-29T10:00:01Z ===== FAILURES =====",
      "2026-12-29T10:00:01Z E   AssertionError: expected 200 == 404",
      "2026-12-29T10:00:01Z FAILED tests/test_api.py::test_health - AssertionError: expected 200 == 404",
      "2026-12-29T10:00:01Z ##[error]Process completed with exit code 1.",
      "2026-12-29T10:00:01Z ##[endgroup]"
    ].join("\n");

    const diagnosis = analyzeJobLogs(log, makeJob("Run pytest"));
    expect(diagnosis.category).toBe("python-pytest");
    expect(diagnosis.exitCode).toBe(1);
    expect(diagnosis.rootCauseLines.some((line) => line.startsWith("FAILED tests/test_api.py"))).toBe(true);
  });

  it("detects Java Maven/Gradle failures", () => {
    const log = [
      "2026-12-29T10:00:00Z ##[group]Build",
      "2026-12-29T10:00:05Z [INFO] Compiling 42 source files",
      "2026-12-29T10:00:06Z [ERROR] Failed to execute goal org.apache.maven.plugins:maven-compiler-plugin",
      "2026-12-29T10:00:06Z [ERROR] BUILD FAILURE",
      "2026-12-29T10:00:06Z ##[error]Process completed with exit code 1.",
      "2026-12-29T10:00:06Z ##[endgroup]"
    ].join("\n");

    const diagnosis = analyzeJobLogs(log, makeJob("Build"));
    expect(diagnosis.category).toBe("java-build");
    expect(diagnosis.rootCauseLines.some((line) => line.includes("BUILD FAILURE"))).toBe(true);
  });

  it("detects Rust cargo errors", () => {
    const log = [
      "2026-12-29T10:00:00Z ##[group]Cargo check",
      "2026-12-29T10:00:02Z error[E0308]: mismatched types",
      "2026-12-29T10:00:02Z error: could not compile `demo` due to previous error",
      "2026-12-29T10:00:02Z ##[error]Process completed with exit code 101.",
      "2026-12-29T10:00:02Z ##[endgroup]"
    ].join("\n");

    const diagnosis = analyzeJobLogs(log, makeJob("Cargo check"));
    expect(diagnosis.category).toBe("rust-cargo");
    expect(diagnosis.exitCode).toBe(101);
  });

  it("detects Go test failures", () => {
    const log = [
      "2026-12-29T10:00:00Z ##[group]Go test",
      "2026-12-29T10:00:02Z --- FAIL: TestParseUrl (0.00s)",
      "2026-12-29T10:00:02Z FAIL\tgithub.com/acme/app\t0.123s",
      "2026-12-29T10:00:02Z ##[error]Process completed with exit code 1.",
      "2026-12-29T10:00:02Z ##[endgroup]"
    ].join("\n");

    const diagnosis = analyzeJobLogs(log, makeJob("Go test"));
    expect(diagnosis.category).toBe("go-test");
  });

  it("detects permission errors", () => {
    const log = [
      "2026-12-29T10:00:00Z ##[group]Deploy",
      "2026-12-29T10:00:01Z ##[error]Resource not accessible by integration",
      "2026-12-29T10:00:01Z ##[endgroup]"
    ].join("\n");

    const diagnosis = analyzeJobLogs(log, makeJob("Deploy"));
    expect(diagnosis.category).toBe("permission-auth");
  });

  it("detects out-of-memory failures", () => {
    const log = [
      "2026-12-29T10:00:00Z ##[group]Build app",
      "2026-12-29T10:00:04Z FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory",
      "2026-12-29T10:00:04Z ##[error]Process completed with exit code 137.",
      "2026-12-29T10:00:04Z ##[endgroup]"
    ].join("\n");

    const diagnosis = analyzeJobLogs(log, makeJob("Build app"));
    expect(diagnosis.category).toBe("oom-timeout");
    expect(diagnosis.exitCode).toBe(137);
  });

  it("falls back to generic error extraction", () => {
    const log = [
      "2026-12-29T10:00:00Z ##[group]Run script",
      "2026-12-29T10:00:01Z bash: ./scripts/check.sh: command not found",
      "2026-12-29T10:00:01Z ##[error]Process completed with exit code 127.",
      "2026-12-29T10:00:01Z ##[endgroup]"
    ].join("\n");

    const diagnosis = analyzeJobLogs(log, makeJob("Run script"));
    expect(diagnosis.category).toBe("generic");
    expect(diagnosis.exitCode).toBe(127);
    expect(diagnosis.rootCauseLines[0]).toContain("command not found");
  });

  it("extracts failure output emitted after ##[endgroup] in real GitHub Actions logs", () => {
    const log = [
      "2026-12-29T10:00:00Z ##[group]Run npm test",
      "2026-12-29T10:00:00Z npm test",
      "2026-12-29T10:00:00Z shell: /usr/bin/bash -e {0}",
      "2026-12-29T10:00:00Z env:",
      "2026-12-29T10:00:00Z   NODE_ENV: test",
      "2026-12-29T10:00:00Z ##[endgroup]",
      "2026-12-29T10:00:01Z > app@1.0.0 test",
      "2026-12-29T10:00:02Z src/parser.ts(12,5): error TS2345: Argument of type 'null' is not assignable to parameter of type 'string'.",
      "2026-12-29T10:00:02Z ##[error]Process completed with exit code 2."
    ].join("\n");

    const diagnosis = analyzeJobLogs(log, makeJob("Run npm test"));
    expect(diagnosis.category).toBe("typescript");
    expect(diagnosis.exitCode).toBe(2);
    expect(diagnosis.rootCauseLines[0]).toContain("error TS2345:");
  });

  it("strips post-job git cleanup and end-action marker noise", () => {
    const log = [
      "2026-12-29T10:00:00Z ##[group]Run checks",
      "2026-12-29T10:00:00Z ##[endgroup]",
      "2026-12-29T10:00:01Z [command]/usr/bin/git config --local --name-only --get-regexp http\\.https\\:\\/\\/github\\.com\\/\\.extraheader",
      "2026-12-29T10:00:01Z http.https://github.com/.extraheader",
      "2026-12-29T10:00:01Z Removing includeIf entries pointing to credentials config files",
      "2026-12-29T10:00:02Z ##[end-action id=__demo.__run;outcome=failure;conclusion=failure;duration_ms=500]",
      "2026-12-29T10:00:02Z Error: expect(received).toBe(expected)",
      "2026-12-29T10:00:02Z ##[error]Process completed with exit code 1."
    ].join("\n");

    const diagnosis = analyzeJobLogs(log, makeJob("Run checks"));
    expect(diagnosis.category).toBe("node-test");
    expect(diagnosis.rootCauseLines[0]).toContain("expect(received)");
  });

  it("classifies PR policy and metadata check failures", () => {
    const log = [
      "2026-12-29T10:00:00Z ##[group]Verify Title Format",
      "2026-12-29T10:00:00Z ##[endgroup]",
      "2026-12-29T10:00:01Z PR title 'FINERACT-3834 :bad spacing' is invalid.",
      "2026-12-29T10:00:01Z ##[error]Process completed with exit code 1."
    ].join("\n");

    const diagnosis = analyzeJobLogs(log, makeJob("Verify Title Format"));
    expect(diagnosis.category).toBe("pr-policy");
    expect(diagnosis.exitCode).toBe(1);
  });

  it("classifies cibuildwheel pytest failures as python-pytest", () => {
    const log = [
      "2026-12-29T10:00:00Z ##[group]Build wheels",
      "2026-12-29T10:00:00Z ##[endgroup]",
      "2026-12-29T10:00:05Z cibuildwheel: Command python -m pytest -vra --pyargs scipy failed with code 1.",
      "2026-12-29T10:00:05Z ##[error]Process completed with exit code 1."
    ].join("\n");

    const diagnosis = analyzeJobLogs(log, makeJob("Build wheels"));
    expect(diagnosis.category).toBe("python-pytest");
  });
});
