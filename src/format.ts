import type { WhyReport } from "./types.js";

function createColors(enabled: boolean) {
  const wrap = (code: string) => (text: string) => (enabled ? `\u001b[${code}m${text}\u001b[0m` : text);
  return {
    bold: wrap("1"),
    dim: wrap("2"),
    red: wrap("31"),
    green: wrap("32"),
    yellow: wrap("33"),
    cyan: wrap("36")
  };
}

export function formatReport(report: WhyReport, useColor?: boolean): string {
  const colorEnabled =
    useColor ?? (Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== "dumb");
  const c = createColors(colorEnabled);

  const lines: string[] = [];
  const exitText = report.diagnosis.exitCode !== null ? ` (exit ${report.diagnosis.exitCode})` : "";

  lines.push(`${c.bold(report.repository)} ${c.dim(`#${report.run.runNumber}`)} ${c.red("FAILED")}`);
  lines.push(`${c.dim("Run:")}  ${report.run.name} (${report.run.headBranch} @ ${report.run.headSha.slice(0, 7)})`);
  lines.push(`${c.dim("Job:")}  ${report.job.name}`);
  lines.push(`${c.dim("Step:")} ${report.diagnosis.failingStepName}${exitText}`);
  lines.push(`${c.dim("Link:")} ${report.job.htmlUrl}`);
  lines.push("");

  lines.push(c.bold(`Why it failed [${report.diagnosis.category}]`));
  if (report.diagnosis.rootCauseLines.length > 0) {
    for (const errLine of report.diagnosis.rootCauseLines) {
      lines.push(`  ${c.red("x")} ${errLine}`);
    }
  } else {
    lines.push(`  ${report.diagnosis.summary}`);
  }

  if (report.diagnosis.hints.length > 0) {
    for (const hint of report.diagnosis.hints) {
      lines.push(`  ${c.cyan("->")} ${hint}`);
    }
  }
  lines.push("");

  if (report.diagnosis.contextLines.length > 0) {
    lines.push(c.bold("Log excerpt"));
    for (const logLine of report.diagnosis.contextLines) {
      lines.push(`  ${c.dim(logLine)}`);
    }
    lines.push("");
  }

  if (report.envMismatches.length > 0) {
    lines.push(c.bold("CI vs local differences"));
    for (const diff of report.envMismatches) {
      const badge =
        diff.severity === "high"
          ? c.red("[high]")
          : diff.severity === "medium"
            ? c.yellow("[med]")
            : c.dim("[low]");
      lines.push(`  ${badge} ${diff.field}: ci=${diff.ciValue} local=${diff.localValue}`);
      lines.push(`         ${c.dim(diff.note)}`);
    }
    lines.push("");
  }

  lines.push(c.bold("Reproduce locally"));
  if (report.repro.shellScript) {
    for (const cmdLine of report.repro.shellScript.split("\n")) {
      lines.push(`  ${c.green("$")} ${cmdLine}`);
    }
  } else {
    lines.push(`  ${c.dim("No shell command extracted from workflow YAML.")}`);
  }

  const allWarnings = [...report.warnings, ...report.repro.warnings];
  if (allWarnings.length > 0) {
    lines.push("");
    lines.push(c.bold("Notes"));
    for (const warning of allWarnings) {
      lines.push(`  ${c.yellow("!")} ${warning}`);
    }
  }

  return lines.join("\n");
}
