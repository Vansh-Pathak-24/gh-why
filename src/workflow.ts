import { parse } from "yaml";
import type {
  MatchedJobContext,
  ParsedWorkflow,
  ToolVersionSpec,
  WorkflowJob,
  WorkflowJobDef,
  WorkflowStepDef
} from "./types.js";

function toStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== undefined && v !== null) {
      out[k] = typeof v === "string" ? v : String(v);
    }
  }
  return out;
}

function normalizeRunsOn(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.map((item) => String(item));
  }
  return [];
}

function expandMatrix(strategy: unknown): Record<string, string>[] {
  if (!strategy || typeof strategy !== "object") {
    return [];
  }
  const matrixObj = (strategy as Record<string, unknown>).matrix;
  if (!matrixObj || typeof matrixObj !== "object" || Array.isArray(matrixObj)) {
    return [];
  }

  const rawMatrix = matrixObj as Record<string, unknown>;
  const axisEntries: Array<[string, string[]]> = [];

  for (const [key, val] of Object.entries(rawMatrix)) {
    if (key === "include" || key === "exclude") {
      continue;
    }
    if (Array.isArray(val) && val.length > 0) {
      axisEntries.push([
        key,
        val.map((item) => (typeof item === "string" ? item : JSON.stringify(item)))
      ]);
    }
  }

  let combinations: Record<string, string>[] = [{}];
  for (const [key, values] of axisEntries) {
    const next: Record<string, string>[] = [];
    for (const combo of combinations) {
      for (const value of values) {
        next.push({ ...combo, [key]: value });
      }
    }
    combinations = next;
  }

  const excludeList = Array.isArray(rawMatrix.exclude) ? rawMatrix.exclude : [];
  if (excludeList.length > 0) {
    combinations = combinations.filter((combo) => {
      return !excludeList.some((rule) => {
        if (!rule || typeof rule !== "object") {
          return false;
        }
        const entries = Object.entries(rule as Record<string, unknown>);
        return entries.every(([k, v]) => combo[k] === String(v));
      });
    });
  }

  const includeList = Array.isArray(rawMatrix.include) ? rawMatrix.include : [];
  for (const item of includeList) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const entry = toStringRecord(item);
    let matchedAny = false;
    combinations = combinations.map((combo) => {
      const overlaps = Object.entries(entry).every(([k, v]) => !(k in combo) || combo[k] === v);
      const sharesAxis = axisEntries.some(([k]) => k in entry);
      if (sharesAxis && overlaps) {
        matchedAny = true;
        return { ...combo, ...entry };
      }
      return combo;
    });
    if (!matchedAny) {
      combinations.push(entry);
    }
  }

  return combinations.filter((combo) => Object.keys(combo).length > 0);
}

export function resolveExpressions(
  input: string,
  matrixValues: Record<string, string>,
  envValues: Record<string, string> = {}
): string {
  return input.replace(/\$\{\{\s*([^}]+?)\s*\}\}/g, (match, expr: string) => {
    const trimmed = expr.trim();
    const matrixMatch = trimmed.match(/^matrix\.([A-Za-z0-9_-]+)$/);
    if (matrixMatch && matrixMatch[1] in matrixValues) {
      return matrixValues[matrixMatch[1]];
    }
    const envMatch = trimmed.match(/^env\.([A-Za-z0-9_-]+)$/);
    if (envMatch && envMatch[1] in envValues) {
      return envValues[envMatch[1]];
    }
    return match;
  });
}

export function parseWorkflowYaml(content: string): ParsedWorkflow {
  const doc = parse(content) as Record<string, unknown> | null;
  if (!doc || typeof doc !== "object") {
    return { env: {}, jobs: {} };
  }

  const defaults = doc.defaults as { run?: { "working-directory"?: string; shell?: string } } | undefined;
  const jobs: Record<string, WorkflowJobDef> = {};
  const rawJobs = doc.jobs;

  if (rawJobs && typeof rawJobs === "object" && !Array.isArray(rawJobs)) {
    for (const [key, rawJob] of Object.entries(rawJobs as Record<string, unknown>)) {
      if (!rawJob || typeof rawJob !== "object") {
        continue;
      }
      const jobObj = rawJob as Record<string, unknown>;
      const jobDefaults = jobObj.defaults as { run?: { "working-directory"?: string; shell?: string } } | undefined;
      const rawSteps = Array.isArray(jobObj.steps) ? jobObj.steps : [];

      const steps: WorkflowStepDef[] = rawSteps
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
        .map((step) => ({
          name: typeof step.name === "string" ? step.name : undefined,
          run: typeof step.run === "string" ? step.run : undefined,
          uses: typeof step.uses === "string" ? step.uses : undefined,
          with: step.with ? toStringRecord(step.with) : undefined,
          env: step.env ? toStringRecord(step.env) : undefined,
          workingDirectory:
            typeof step["working-directory"] === "string" ? step["working-directory"] : undefined,
          shell: typeof step.shell === "string" ? step.shell : undefined
        }));

      jobs[key] = {
        key,
        name: typeof jobObj.name === "string" ? jobObj.name : undefined,
        runsOn: normalizeRunsOn(jobObj["runs-on"]),
        env: toStringRecord(jobObj.env),
        defaultWorkingDirectory: jobDefaults?.run?.["working-directory"],
        defaultShell: jobDefaults?.run?.shell,
        matrix: expandMatrix(jobObj.strategy),
        steps
      };
    }
  }

  return {
    name: typeof doc.name === "string" ? doc.name : undefined,
    env: toStringRecord(doc.env),
    defaultWorkingDirectory: defaults?.run?.["working-directory"],
    defaultShell: defaults?.run?.shell,
    jobs
  };
}

function matchJobCandidate(
  jobDef: WorkflowJobDef,
  displayName: string
): { score: number; matrixValues: Record<string, string> } | null {
  const normalizedTarget = displayName.trim();
  const baseName = (jobDef.name ?? jobDef.key).trim();

  if (jobDef.matrix.length > 0) {
    for (const combo of jobDef.matrix) {
      if (jobDef.name && jobDef.name.includes("${{")) {
        const rendered = resolveExpressions(jobDef.name, combo).trim();
        if (rendered === normalizedTarget) {
          return { score: 100, matrixValues: combo };
        }
      }
      const values = Object.values(combo);
      const renderedDefault = `${baseName} (${values.join(", ")})`;
      if (renderedDefault === normalizedTarget) {
        return { score: 95, matrixValues: combo };
      }
      if (
        normalizedTarget.startsWith(`${baseName} (`) &&
        normalizedTarget.endsWith(")")
      ) {
        const inside = normalizedTarget.slice(baseName.length + 2, -1);
        const parts = inside.split(",").map((p) => p.trim());
        const allMatch = parts.every((part) => values.includes(part));
        if (allMatch && parts.length === values.length) {
          return { score: 90, matrixValues: combo };
        }
      }
    }
  }

  if (baseName === normalizedTarget) {
    return { score: 100, matrixValues: {} };
  }
  if (jobDef.key === normalizedTarget) {
    return { score: 85, matrixValues: {} };
  }
  if (normalizedTarget.startsWith(`${baseName} (`) || normalizedTarget.startsWith(`${jobDef.key} (`)) {
    const inside = normalizedTarget.slice(normalizedTarget.indexOf("(") + 1, normalizedTarget.lastIndexOf(")"));
    const parts = inside.split(",").map((p) => p.trim()).filter(Boolean);
    const inferred: Record<string, string> = {};
    if (jobDef.matrix.length > 0) {
      const match = jobDef.matrix.find((combo) => {
        const vals = Object.values(combo);
        return parts.every((p) => vals.includes(p));
      });
      if (match) {
        return { score: 80, matrixValues: match };
      }
    }
    parts.forEach((p, idx) => {
      inferred[`matrix_${idx}`] = p;
    });
    return { score: 70, matrixValues: inferred };
  }
  return null;
}

function extractToolsFromSteps(
  steps: WorkflowStepDef[],
  matrixValues: Record<string, string>,
  envValues: Record<string, string>
): ToolVersionSpec[] {
  const specs: ToolVersionSpec[] = [];

  for (const step of steps) {
    if (!step.uses) {
      continue;
    }
    const uses = step.uses.toLowerCase();
    const withArgs = step.with ?? {};
    const resolve = (raw?: string): string | undefined => {
      if (!raw) {
        return undefined;
      }
      const value = resolveExpressions(raw, matrixValues, envValues).trim();
      return value && !value.includes("${{") ? value : undefined;
    };

    if (uses.startsWith("actions/setup-node")) {
      const version = resolve(withArgs["node-version"]);
      if (version) {
        specs.push({ tool: "node", version, source: step.uses });
      }
    } else if (uses.startsWith("actions/setup-python")) {
      const version = resolve(withArgs["python-version"]);
      if (version) {
        specs.push({ tool: "python", version, source: step.uses });
      }
    } else if (uses.startsWith("actions/setup-java")) {
      const version = resolve(withArgs["java-version"]);
      if (version) {
        specs.push({ tool: "java", version, source: step.uses });
      }
    } else if (uses.startsWith("actions/setup-go")) {
      const version = resolve(withArgs["go-version"]);
      if (version) {
        specs.push({ tool: "go", version, source: step.uses });
      }
    } else if (uses.startsWith("dtolnay/rust-toolchain")) {
      const version = resolve(withArgs.toolchain) ?? "stable";
      specs.push({ tool: "rust", version, source: step.uses });
    } else if (uses.startsWith("oven-sh/setup-bun")) {
      const version = resolve(withArgs["bun-version"]);
      if (version) {
        specs.push({ tool: "bun", version, source: step.uses });
      }
    } else if (uses.startsWith("pnpm/action-setup")) {
      const version = resolve(withArgs.version);
      if (version) {
        specs.push({ tool: "pnpm", version, source: step.uses });
      }
    }
  }

  return specs;
}

function collectExprRefs(text: string, prefix: "secrets" | "env"): string[] {
  const refs = new Set<string>();
  const pattern = new RegExp(`\\b${prefix}\\.([A-Za-z_][A-Za-z0-9_]*)`, "g");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    refs.add(match[1]);
  }
  return Array.from(refs);
}

function findFailingStepDef(steps: WorkflowStepDef[], failingStepName?: string): WorkflowStepDef | null {
  if (!failingStepName) {
    return null;
  }
  const normalized = failingStepName.trim().toLowerCase();
  const strippedRunPrefix = normalized.replace(/^run\s+/, "").trim();
  for (const step of steps) {
    if (step.name && step.name.trim().toLowerCase() === normalized) {
      return step;
    }
  }
  for (const step of steps) {
    if (!step.run) {
      continue;
    }
    const firstLine = step.run.trim().split("\n")[0].trim().toLowerCase();
    if (firstLine && (normalized === `run ${firstLine}` || strippedRunPrefix === firstLine || normalized.includes(firstLine))) {
      return step;
    }
  }
  for (const step of steps) {
    if (step.name && normalized.includes(step.name.trim().toLowerCase())) {
      return step;
    }
  }
  return null;
}

export function matchJobContext(
  workflow: ParsedWorkflow,
  job: WorkflowJob,
  failingStepName?: string
): MatchedJobContext | null {
  let best: { def: WorkflowJobDef; score: number; matrixValues: Record<string, string> } | null = null;

  for (const def of Object.values(workflow.jobs)) {
    const candidate = matchJobCandidate(def, job.name);
    if (candidate && (!best || candidate.score > best.score)) {
      best = { def, score: candidate.score, matrixValues: candidate.matrixValues };
    }
  }

  if (!best) {
    const allDefs = Object.values(workflow.jobs);
    if (allDefs.length === 1) {
      best = { def: allDefs[0], score: 50, matrixValues: {} };
    } else {
      return null;
    }
  }

  const failingStepDef = findFailingStepDef(best.def.steps, failingStepName);
  const mergedEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries({
    ...workflow.env,
    ...best.def.env,
    ...(failingStepDef?.env ?? {})
  })) {
    mergedEnv[k] = resolveExpressions(v, best.matrixValues, mergedEnv);
  }

  const resolvedRunsOn = best.def.runsOn.map((entry) =>
    resolveExpressions(entry, best.matrixValues, mergedEnv)
  );

  const secretRefs = new Set<string>();
  const envRefs = new Set<string>();
  const scanSources: Array<string | undefined> = [
    ...Object.values(workflow.env),
    ...Object.values(best.def.env),
    ...(failingStepDef ? [failingStepDef.run, ...Object.values(failingStepDef.env ?? {})] : [])
  ];
  for (const step of best.def.steps) {
    scanSources.push(...Object.values(step.env ?? {}));
    if (step.with) {
      scanSources.push(...Object.values(step.with));
    }
  }
  for (const src of scanSources) {
    if (!src) {
      continue;
    }
    for (const ref of collectExprRefs(src, "secrets")) {
      if (ref !== "GITHUB_TOKEN") {
        secretRefs.add(ref);
      }
    }
    for (const ref of collectExprRefs(src, "env")) {
      envRefs.add(ref);
    }
  }

  const workingDirectory =
    failingStepDef?.workingDirectory ??
    best.def.defaultWorkingDirectory ??
    workflow.defaultWorkingDirectory;
  const shell =
    failingStepDef?.shell ??
    best.def.defaultShell ??
    workflow.defaultShell;

  return {
    jobKey: best.def.key,
    jobName: best.def.name ? resolveExpressions(best.def.name, best.matrixValues, mergedEnv) : best.def.key,
    runsOn: resolvedRunsOn,
    matrixValues: best.matrixValues,
    env: mergedEnv,
    tools: extractToolsFromSteps(best.def.steps, best.matrixValues, mergedEnv),
    secretRefs: Array.from(secretRefs).sort(),
    envRefs: Array.from(envRefs).sort(),
    failingStepDef,
    workingDirectory: workingDirectory
      ? resolveExpressions(workingDirectory, best.matrixValues, mergedEnv)
      : undefined,
    shell
  };
}
