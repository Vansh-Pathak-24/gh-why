import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { getHelpText, parseCliArgs } from "./cli-args.js";
import { collectLocalEnv, diffEnvironment } from "./env-diff.js";
import { formatReport } from "./format.js";
import { GitHubClient, parseRunTarget, resolveGitHubToken } from "./github.js";
import { analyzeJobLogs } from "./log-analyzer.js";
import { buildReproPlan, executeRepro } from "./repro.js";
import type { CliOptions, MatchedJobContext, WhyReport, WorkflowJob, WorkflowRun } from "./types.js";
import { matchJobContext, parseWorkflowYaml } from "./workflow.js";

const VERSION = "0.1.0";

function selectFailedJob(jobs: WorkflowJob[], jobId?: number, jobFilter?: string): { job: WorkflowJob; warning?: string } {
  if (jobId !== undefined) {
    const exact = jobs.find((job) => job.id === jobId);
    if (!exact) {
      throw new Error(`Job ${jobId} was not found in this workflow run.`);
    }
    return { job: exact };
  }

  const failed = jobs.filter((job) => job.conclusion === "failure" || job.conclusion === "timed_out");
  const cancelled = jobs.filter((job) => job.conclusion === "cancelled" || job.conclusion === "action_required");
  const pool = failed.length > 0 ? failed : cancelled.length > 0 ? cancelled : jobs;

  if (jobFilter) {
    const needle = jobFilter.toLowerCase();
    const matched = pool.find((job) => job.name.toLowerCase().includes(needle));
    if (!matched) {
      throw new Error(`No job matched "${jobFilter}". Available: ${pool.map((j) => j.name).join(", ")}`);
    }
    return { job: matched };
  }

  if (pool.length === 0) {
    throw new Error("This workflow run has no jobs yet.");
  }

  if (failed.length === 0 && cancelled.length > 0) {
    return {
      job: pool[0],
      warning: `No job had conclusion "failure" or "timed_out"; picked "${pool[0].name}" (${pool[0].conclusion}).`
    };
  }

  if (failed.length === 0) {
    return {
      job: pool[0],
      warning: `No failed job found in the latest attempt; picked "${pool[0].name}" (${pool[0].conclusion ?? pool[0].status}).`
    };
  }

  return { job: pool[0] };
}

export interface AnalyzeOptions {
  target?: string;
  repo?: string;
  branch?: string;
  job?: string;
  noEnv?: boolean;
  lines?: number;
  cwd?: string;
  client?: GitHubClient;
}

export async function analyzeRun(options: AnalyzeOptions = {}): Promise<WhyReport> {
  const cwd = options.cwd ?? process.cwd();
  const target = parseRunTarget(options.target, options.repo, options.branch, cwd);
  const client = options.client ?? new GitHubClient({ token: resolveGitHubToken() });

  let run: WorkflowRun;
  if (target.kind === "run" || target.kind === "job") {
    run = await client.getRun(target.owner, target.repo, target.runId!);
  } else if (target.kind === "pr") {
    run = await client.getRunForPullRequest(target.owner, target.repo, target.prNumber!);
  } else {
    run = await client.getLatestFailedRun(target.owner, target.repo, target.branch);
  }

  const jobs = await client.getRunJobs(target.owner, target.repo, run.id);
  const { job, warning: selectionWarning } = selectFailedJob(jobs, target.jobId, options.job);
  const warnings: string[] = [];

  if (selectionWarning) {
    warnings.push(
      run.runAttempt > 1
        ? `${selectionWarning} This run is on attempt #${run.runAttempt}, so the original failure may be in an earlier attempt.`
        : selectionWarning
    );
  }

  if (jobs.filter((j) => j.conclusion === "failure" || j.conclusion === "timed_out").length > 1 && !options.job && !target.jobId) {
    const others = jobs
      .filter((j) => (j.conclusion === "failure" || j.conclusion === "timed_out") && j.id !== job.id)
      .map((j) => j.name);
    warnings.push(`Other failed jobs in this run: ${others.join(", ")}. Pass --job <name> to inspect one.`);
  }

  let rawLog = "";
  try {
    rawLog = await client.getJobLogs(target.owner, target.repo, job.id);
  } catch (err) {
    warnings.push(`Could not download logs for "${job.name}" (${(err as Error).message}).`);
  }
  const diagnosis = analyzeJobLogs(rawLog, job, options.lines ?? 25);

  let context: MatchedJobContext | null = null;
  if (run.path) {
    const workflowYaml = await client.getWorkflowFile(target.owner, target.repo, run.path, run.headSha, cwd);
    if (workflowYaml) {
      const parsed = parseWorkflowYaml(workflowYaml);
      context = matchJobContext(parsed, job, diagnosis.failingStepName);
    } else {
      warnings.push(`Could not fetch workflow file "${run.path}" at ${run.headSha.slice(0, 7)}.`);
    }
  }

  const toolsNeeded = context ? context.tools.map((t) => t.tool) : [];
  const localEnv = options.noEnv ? null : collectLocalEnv(toolsNeeded, cwd);
  const envMismatches = localEnv ? diffEnvironment(job, context, localEnv) : [];
  const repro = buildReproPlan(context, diagnosis.failingStepName, localEnv);

  return {
    repository: `${target.owner}/${target.repo}`,
    run,
    job,
    diagnosis,
    envMismatches,
    repro,
    warnings
  };
}

export async function runCli(argv: string[]): Promise<number> {
  let options: CliOptions;
  try {
    options = parseCliArgs(argv);
  } catch (err) {
    process.stderr.write(`${(err as Error).message}\n`);
    return 1;
  }

  if (options.help) {
    process.stdout.write(`${getHelpText()}\n`);
    return 0;
  }
  if (options.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }

  try {
    const report = await analyzeRun({
      target: options.target,
      repo: options.repo,
      branch: options.branch,
      job: options.job,
      noEnv: options.noEnv,
      lines: options.lines
    });

    if (options.json) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(`${formatReport(report)}\n`);
    }

    if (options.run) {
      if (!report.repro.canRunAutomatically) {
        process.stderr.write("\nCannot run this step automatically. Review the notes above.\n");
        return 1;
      }
      process.stdout.write("\nRunning repro locally...\n");
      return executeRepro(report.repro);
    }

    return 0;
  } catch (err) {
    if (options.json) {
      process.stdout.write(`${JSON.stringify({ error: (err as Error).message }, null, 2)}\n`);
    } else {
      process.stderr.write(`error: ${(err as Error).message}\n`);
    }
    return 1;
  }
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}

export { parseCliArgs, getHelpText } from "./cli-args.js";
export { collectLocalEnv, diffEnvironment } from "./env-diff.js";
export { formatReport } from "./format.js";
export { GitHubApiError, GitHubClient, parseRunTarget, resolveGitHubToken } from "./github.js";
export { analyzeJobLogs, stripLogLine } from "./log-analyzer.js";
export { buildReproPlan, executeRepro } from "./repro.js";
export { matchJobContext, parseWorkflowYaml } from "./workflow.js";
export type * from "./types.js";
