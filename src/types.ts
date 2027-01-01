export type TargetKind = "run" | "job" | "pr" | "latest";

export interface RunTarget {
  kind: TargetKind;
  owner: string;
  repo: string;
  runId?: number;
  jobId?: number;
  prNumber?: number;
  branch?: string;
}

export interface WorkflowRun {
  id: number;
  name: string;
  displayTitle: string;
  status: string;
  conclusion: string | null;
  headBranch: string;
  headSha: string;
  event: string;
  path: string;
  htmlUrl: string;
  createdAt: string;
  updatedAt: string;
  runNumber: number;
  runAttempt: number;
}

export interface WorkflowStep {
  name: string;
  status: string;
  conclusion: string | null;
  number: number;
  startedAt: string | null;
  completedAt: string | null;
}

export interface WorkflowJob {
  id: number;
  runId: number;
  name: string;
  status: string;
  conclusion: string | null;
  htmlUrl: string;
  runnerName: string | null;
  runnerOs: string | null;
  labels: string[];
  startedAt: string | null;
  completedAt: string | null;
  steps: WorkflowStep[];
}

export interface WorkflowStepDef {
  name?: string;
  run?: string;
  uses?: string;
  with?: Record<string, string>;
  env?: Record<string, string>;
  workingDirectory?: string;
  shell?: string;
}

export interface ToolVersionSpec {
  tool: "node" | "python" | "java" | "go" | "rust" | "bun" | "pnpm";
  version: string;
  source: string;
}

export interface WorkflowJobDef {
  key: string;
  name?: string;
  runsOn: string[];
  env: Record<string, string>;
  defaultWorkingDirectory?: string;
  defaultShell?: string;
  matrix: Record<string, string>[];
  steps: WorkflowStepDef[];
}

export interface MatchedJobContext {
  jobKey: string;
  jobName: string;
  runsOn: string[];
  matrixValues: Record<string, string>;
  env: Record<string, string>;
  tools: ToolVersionSpec[];
  secretRefs: string[];
  envRefs: string[];
  failingStepDef: WorkflowStepDef | null;
  workingDirectory?: string;
  shell?: string;
}

export interface ParsedWorkflow {
  name?: string;
  env: Record<string, string>;
  defaultWorkingDirectory?: string;
  defaultShell?: string;
  jobs: Record<string, WorkflowJobDef>;
}

export type FailureCategory =
  | "typescript"
  | "node-test"
  | "python-pytest"
  | "java-build"
  | "rust-cargo"
  | "go-test"
  | "lint-format"
  | "pr-policy"
  | "permission-auth"
  | "missing-env"
  | "oom-timeout"
  | "generic";

export interface FailureDiagnosis {
  category: FailureCategory;
  summary: string;
  exitCode: number | null;
  failingStepName: string;
  rootCauseLines: string[];
  contextLines: string[];
  hints: string[];
}

export type MismatchSeverity = "high" | "medium" | "low";

export interface EnvMismatch {
  field: string;
  ciValue: string;
  localValue: string;
  severity: MismatchSeverity;
  note: string;
}

export interface LocalEnvSnapshot {
  os: string;
  arch: string;
  platformLabel: string;
  toolVersions: Record<string, string | null>;
  envKeys: string[];
  dotEnvKeys: string[];
}

export interface ReproPlan {
  workingDirectory: string | null;
  env: Record<string, string>;
  commands: string[];
  shellScript: string;
  warnings: string[];
  canRunAutomatically: boolean;
}

export interface WhyReport {
  repository: string;
  run: WorkflowRun;
  job: WorkflowJob;
  diagnosis: FailureDiagnosis;
  envMismatches: EnvMismatch[];
  repro: ReproPlan;
  warnings: string[];
}

export interface CliOptions {
  target?: string;
  repo?: string;
  branch?: string;
  job?: string;
  run: boolean;
  json: boolean;
  noEnv: boolean;
  lines: number;
  help: boolean;
  version: boolean;
}
