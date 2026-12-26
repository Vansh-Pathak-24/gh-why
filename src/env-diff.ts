import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { arch, platform } from "node:os";
import { resolve } from "node:path";
import type { EnvMismatch, LocalEnvSnapshot, MatchedJobContext, WorkflowJob } from "./types.js";

const TOOL_VERSION_COMMANDS: Record<string, { cmd: string; args: string[] }> = {
  node: { cmd: "node", args: ["-v"] },
  python: { cmd: "python3", args: ["--version"] },
  java: { cmd: "java", args: ["-version"] },
  go: { cmd: "go", args: ["version"] },
  rust: { cmd: "rustc", args: ["--version"] },
  bun: { cmd: "bun", args: ["-v"] },
  pnpm: { cmd: "pnpm", args: ["-v"] }
};

export function normalizeOsFamily(raw: string): "linux" | "macos" | "windows" | "unknown" {
  const lower = raw.toLowerCase();
  if (lower.includes("ubuntu") || lower.includes("linux") || lower.includes("debian")) {
    return "linux";
  }
  if (lower.includes("macos") || lower.includes("darwin") || lower.includes("mac")) {
    return "macos";
  }
  if (lower.includes("windows") || lower.includes("win32") || lower.includes("win")) {
    return "windows";
  }
  return "unknown";
}

function readToolVersion(tool: string): string | null {
  const spec = TOOL_VERSION_COMMANDS[tool];
  if (!spec) {
    return null;
  }
  try {
    const out = execFileSync(spec.cmd, spec.args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    });
    const match = out.match(/(\d+\.\d+(?:\.\d+)?)/);
    return match ? match[1] : out.trim().split("\n")[0] || null;
  } catch (err) {
    const stderr = (err as { stderr?: Buffer | string }).stderr;
    if (stderr) {
      const text = typeof stderr === "string" ? stderr : stderr.toString("utf8");
      const match = text.match(/(\d+\.\d+(?:\.\d+)?)/);
      if (match) {
        return match[1];
      }
    }
    return null;
  }
}

export function extractDotEnvKeys(cwd: string = process.cwd()): string[] {
  const keys = new Set<string>();
  for (const filename of [".env", ".env.local"]) {
    const filePath = resolve(cwd, filename);
    if (!existsSync(filePath)) {
      continue;
    }
    try {
      const content = readFileSync(filePath, "utf8");
      for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) {
          continue;
        }
        const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
        if (match) {
          keys.add(match[1]);
        }
      }
    } catch {
      continue;
    }
  }
  return Array.from(keys).sort();
}

export function collectLocalEnv(
  toolsNeeded: string[],
  cwd: string = process.cwd()
): LocalEnvSnapshot {
  const uniqueTools = Array.from(new Set(toolsNeeded));
  const toolVersions: Record<string, string | null> = {};
  for (const tool of uniqueTools) {
    toolVersions[tool] = readToolVersion(tool);
  }
  const os = platform();
  const cpuArch = arch();
  return {
    os,
    arch: cpuArch,
    platformLabel: `${os}-${cpuArch}`,
    toolVersions,
    envKeys: Object.keys(process.env).sort(),
    dotEnvKeys: extractDotEnvKeys(cwd)
  };
}

function parseSemverParts(raw: string): [number, number | null, number | null] | null {
  const cleaned = raw.trim().replace(/^[v^~>=<\s]+/, "").replace(/\.x$/i, "");
  const match = cleaned.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!match) {
    return null;
  }
  return [
    Number(match[1]),
    match[2] !== undefined ? Number(match[2]) : null,
    match[3] !== undefined ? Number(match[3]) : null
  ];
}

function isVersionCompatible(ciSpec: string, localVersion: string): boolean {
  const ciParts = parseSemverParts(ciSpec);
  const localParts = parseSemverParts(localVersion);
  if (!ciParts || !localParts) {
    return ciSpec.trim() === localVersion.trim();
  }
  if (ciParts[0] !== localParts[0]) {
    return false;
  }
  if (ciParts[1] !== null && ciParts[1] !== localParts[1]) {
    return false;
  }
  return true;
}

export function diffEnvironment(
  job: WorkflowJob,
  context: MatchedJobContext | null,
  localEnv: LocalEnvSnapshot
): EnvMismatch[] {
  const mismatches: EnvMismatch[] = [];

  const ciRunnerHint = context?.runsOn[0] ?? job.runnerOs ?? job.labels[0];
  if (ciRunnerHint) {
    const ciOs = normalizeOsFamily(ciRunnerHint);
    const localOs = normalizeOsFamily(localEnv.os);
    if (ciOs !== "unknown" && localOs !== "unknown" && ciOs !== localOs) {
      mismatches.push({
        field: "os",
        ciValue: ciRunnerHint,
        localValue: localEnv.platformLabel,
        severity: "medium",
        note: "Case sensitivity, path separators, or OS-specific binaries may behave differently."
      });
    }
  }

  if (!context) {
    return mismatches;
  }

  for (const spec of context.tools) {
    const localVer = localEnv.toolVersions[spec.tool];
    if (!localVer) {
      mismatches.push({
        field: `${spec.tool} version`,
        ciValue: spec.version,
        localValue: "not installed",
        severity: "high",
        note: `Install ${spec.tool} ${spec.version} locally or verify it is on PATH.`
      });
      continue;
    }
    if (!isVersionCompatible(spec.version, localVer)) {
      const ciParts = parseSemverParts(spec.version);
      const localParts = parseSemverParts(localVer);
      const majorDiff = ciParts && localParts && ciParts[0] !== localParts[0];
      mismatches.push({
        field: `${spec.tool} version`,
        ciValue: spec.version,
        localValue: localVer,
        severity: majorDiff ? "high" : "medium",
        note: majorDiff
          ? `Major ${spec.tool} version mismatch between CI and local machine.`
          : `Minor ${spec.tool} version differs from CI.`
      });
    }
  }

  const knownLocalKeys = new Set([...localEnv.envKeys, ...localEnv.dotEnvKeys]);
  for (const secret of context.secretRefs) {
    if (!knownLocalKeys.has(secret)) {
      mismatches.push({
        field: `secret:${secret}`,
        ciValue: "referenced in workflow",
        localValue: "unset locally",
        severity: "low",
        note: `Not found in process.env or .env/.env.local. Export ${secret} before running if the step requires it.`
      });
    }
  }

  return mismatches;
}
