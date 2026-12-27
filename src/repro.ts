import { spawnSync } from "node:child_process";
import type { LocalEnvSnapshot, MatchedJobContext, ReproPlan } from "./types.js";
import { resolveExpressions } from "./workflow.js";

function quoteShellValue(value: string): string {
  if (/^[A-Za-z0-9_./:@%+=,-]+$/.test(value)) {
    return value;
  }
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function isSafeEnvEntry(key: string, value: string): boolean {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
    return false;
  }
  if (value.includes("${{")) {
    return false;
  }
  return true;
}

export function buildReproPlan(
  context: MatchedJobContext | null,
  failingStepName: string,
  localEnv: LocalEnvSnapshot | null
): ReproPlan {
  const warnings: string[] = [];
  const env: Record<string, string> = {};
  const commands: string[] = [];
  const workingDirectory = context?.workingDirectory ?? null;

  if (context) {
    for (const [key, rawValue] of Object.entries(context.env)) {
      const resolved = resolveExpressions(rawValue, context.matrixValues, env);
      if (resolved.includes("${{")) {
        warnings.push(`Skipped dynamic env var ${key}=${rawValue} (cannot resolve locally).`);
        continue;
      }
      if (isSafeEnvEntry(key, resolved)) {
        env[key] = resolved;
      }
    }

    if (context.failingStepDef?.run) {
      const rawRun = resolveExpressions(context.failingStepDef.run, context.matrixValues, env).trim();
      if (rawRun.includes("${{")) {
        warnings.push("Step command contains unresolved GitHub Actions expressions. Review before running.");
      }
      for (const line of rawRun.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) {
          commands.push(trimmed);
        }
      }
    } else if (context.failingStepDef?.uses) {
      warnings.push(
        `Failing step uses "${context.failingStepDef.uses}" instead of a shell command, so it cannot be run directly with --run.`
      );
    }

    if (context.secretRefs.length > 0 && localEnv) {
      const available = new Set([...localEnv.envKeys, ...localEnv.dotEnvKeys]);
      const missing = context.secretRefs.filter((name) => !available.has(name));
      if (missing.length > 0) {
        warnings.push(`Missing secrets locally: ${missing.join(", ")}.`);
      }
    }
  } else {
    warnings.push(`Could not match "${failingStepName}" to a workflow YAML run step.`);
  }

  const lines: string[] = [];
  if (workingDirectory) {
    lines.push(`cd ${quoteShellValue(workingDirectory)}`);
  }
  for (const [key, value] of Object.entries(env)) {
    lines.push(`export ${key}=${quoteShellValue(value)}`);
  }
  for (const cmd of commands) {
    lines.push(cmd);
  }

  const hasUnresolvedExpr = commands.some((cmd) => cmd.includes("${{"));
  const canRunAutomatically = commands.length > 0 && !hasUnresolvedExpr;

  return {
    workingDirectory,
    env,
    commands,
    shellScript: lines.join("\n"),
    warnings,
    canRunAutomatically
  };
}

export function executeRepro(plan: ReproPlan, cwd: string = process.cwd()): number {
  if (!plan.shellScript.trim()) {
    throw new Error("No local reproduction command available for this step.");
  }
  const result = spawnSync("bash", ["-e", "-c", plan.shellScript], {
    cwd,
    stdio: "inherit",
    env: { ...process.env, ...plan.env }
  });
  if (result.error) {
    throw result.error;
  }
  return result.status ?? 1;
}
