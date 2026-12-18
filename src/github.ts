import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { RunTarget, WorkflowJob, WorkflowRun } from "./types.js";

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const RUN_URL_PATTERN = /github\.com\/([^/]+)\/([^/]+)\/actions\/runs\/(\d+)(?:\/job\/(\d+))?/i;
const PR_URL_PATTERN = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/i;
const SSH_REMOTE_PATTERN = /^(?:ssh:\/\/)?git@[^:/]+[:/]([^/]+)\/(.+?)(?:\.git)?\/?$/;
const HTTPS_REMOTE_PATTERN = /^https?:\/\/[^/]+\/([^/]+)\/(.+?)(?:\.git)?\/?$/;

export function parseRepoSlug(slug: string): { owner: string; repo: string } {
  const trimmed = slug.trim().replace(/\.git$/, "");
  if (!REPO_PATTERN.test(trimmed)) {
    throw new Error(`Invalid repository format "${slug}". Expected owner/repo.`);
  }
  const [owner, repo] = trimmed.split("/");
  return { owner, repo };
}

export function parseGitRemoteUrl(url: string): { owner: string; repo: string } | null {
  const trimmed = url.trim();
  const sshMatch = trimmed.match(SSH_REMOTE_PATTERN);
  if (sshMatch) {
    return { owner: sshMatch[1], repo: sshMatch[2] };
  }
  const httpsMatch = trimmed.match(HTTPS_REMOTE_PATTERN);
  if (httpsMatch) {
    return { owner: httpsMatch[1], repo: httpsMatch[2] };
  }
  return null;
}

export function detectLocalGitRepo(cwd: string = process.cwd()): { owner: string; repo: string } | null {
  try {
    const raw = execFileSync("git", ["remote", "get-url", "origin"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    });
    return parseGitRemoteUrl(raw);
  } catch {
    return null;
  }
}

export function detectLocalGitBranch(cwd: string = process.cwd()): string | undefined {
  try {
    const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
    if (!branch || branch === "HEAD") {
      return undefined;
    }
    return branch;
  } catch {
    return undefined;
  }
}

export function parseRunTarget(
  input?: string,
  repoOverride?: string,
  branchOverride?: string,
  cwd: string = process.cwd()
): RunTarget {
  const trimmed = input?.trim();

  if (trimmed) {
    const runMatch = trimmed.match(RUN_URL_PATTERN);
    if (runMatch) {
      const owner = runMatch[1];
      const repo = runMatch[2].replace(/\.git$/, "");
      const runId = Number(runMatch[3]);
      if (runMatch[4]) {
        return { kind: "job", owner, repo, runId, jobId: Number(runMatch[4]) };
      }
      return { kind: "run", owner, repo, runId };
    }

    const prMatch = trimmed.match(PR_URL_PATTERN);
    if (prMatch) {
      return {
        kind: "pr",
        owner: prMatch[1],
        repo: prMatch[2].replace(/\.git$/, ""),
        prNumber: Number(prMatch[3])
      };
    }

    if (/^\d+$/.test(trimmed)) {
      const repoRef = repoOverride ? parseRepoSlug(repoOverride) : detectLocalGitRepo(cwd);
      if (!repoRef) {
        throw new Error("Could not detect repository from git remote. Pass --repo owner/repo.");
      }
      return {
        kind: "run",
        owner: repoRef.owner,
        repo: repoRef.repo,
        runId: Number(trimmed)
      };
    }

    throw new Error(`Unrecognized target "${trimmed}". Pass a GitHub Actions run URL, job URL, PR URL, or numeric run ID.`);
  }

  const repoRef = repoOverride ? parseRepoSlug(repoOverride) : detectLocalGitRepo(cwd);
  if (!repoRef) {
    throw new Error("Not inside a git repo with a GitHub origin remote. Pass a run URL or --repo owner/repo.");
  }

  const branch = branchOverride ?? (repoOverride ? undefined : detectLocalGitBranch(cwd));
  return {
    kind: "latest",
    owner: repoRef.owner,
    repo: repoRef.repo,
    branch
  };
}

export function resolveGitHubToken(): string | undefined {
  const envToken = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (envToken && envToken.trim()) {
    return envToken.trim();
  }
  try {
    const token = execFileSync("gh", ["auth", "token"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
    return token || undefined;
  } catch {
    return undefined;
  }
}

interface RawWorkflowRun {
  id: number;
  name?: string;
  display_title?: string;
  status: string;
  conclusion: string | null;
  head_branch: string;
  head_sha: string;
  event: string;
  path: string;
  html_url: string;
  created_at: string;
  updated_at: string;
  run_number: number;
  run_attempt?: number;
}

interface RawWorkflowJob {
  id: number;
  run_id: number;
  name: string;
  status: string;
  conclusion: string | null;
  html_url: string;
  runner_name?: string | null;
  runner_os?: string | null;
  labels?: string[];
  started_at?: string | null;
  completed_at?: string | null;
  steps?: Array<{
    name: string;
    status: string;
    conclusion: string | null;
    number: number;
    started_at?: string | null;
    completed_at?: string | null;
  }>;
}

function mapRun(raw: RawWorkflowRun): WorkflowRun {
  return {
    id: raw.id,
    name: raw.name ?? raw.display_title ?? `Run #${raw.run_number}`,
    displayTitle: raw.display_title ?? raw.name ?? `Run #${raw.run_number}`,
    status: raw.status,
    conclusion: raw.conclusion,
    headBranch: raw.head_branch,
    headSha: raw.head_sha,
    event: raw.event,
    path: raw.path,
    htmlUrl: raw.html_url,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    runNumber: raw.run_number,
    runAttempt: raw.run_attempt ?? 1
  };
}

function mapJob(raw: RawWorkflowJob): WorkflowJob {
  return {
    id: raw.id,
    runId: raw.run_id,
    name: raw.name,
    status: raw.status,
    conclusion: raw.conclusion,
    htmlUrl: raw.html_url,
    runnerName: raw.runner_name ?? null,
    runnerOs: raw.runner_os ?? null,
    labels: raw.labels ?? [],
    startedAt: raw.started_at ?? null,
    completedAt: raw.completed_at ?? null,
    steps: (raw.steps ?? []).map((step) => ({
      name: step.name,
      status: step.status,
      conclusion: step.conclusion,
      number: step.number,
      startedAt: step.started_at ?? null,
      completedAt: step.completed_at ?? null
    }))
  };
}

export class GitHubApiError extends Error {
  readonly status: number;
  readonly url: string;

  constructor(message: string, status: number, url: string) {
    super(message);
    this.name = "GitHubApiError";
    this.status = status;
    this.url = url;
  }
}

export class GitHubClient {
  private readonly token?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;

  constructor(options: { token?: string; fetchImpl?: typeof fetch; baseUrl?: string } = {}) {
    this.token = options.token;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.baseUrl = (options.baseUrl ?? "https://api.github.com").replace(/\/$/, "");
  }

  private headers(accept = "application/vnd.github+json"): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: accept,
      "User-Agent": "gh-why/0.1.0",
      "X-GitHub-Api-Version": "2022-11-28"
    };
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    return headers;
  }

  private async requestJson<T>(path: string): Promise<T> {
    const url = path.startsWith("http") ? path : `${this.baseUrl}${path}`;
    const res = await this.fetchImpl(url, { headers: this.headers() });
    if (!res.ok) {
      const hint = this.formatErrorHint(res.status);
      throw new GitHubApiError(`GitHub API ${res.status} for ${path}.${hint}`, res.status, url);
    }
    return (await res.json()) as T;
  }

  private formatErrorHint(status: number): string {
    if (status === 401) {
      return " Check GITHUB_TOKEN / GH_TOKEN or run `gh auth login`.";
    }
    if (status === 403) {
      return " You may be rate-limited or missing repo/actions read access. Set GITHUB_TOKEN or run `gh auth login`.";
    }
    if (status === 404) {
      return " Verify the repo, run ID, or token permissions for private repositories.";
    }
    return "";
  }

  async getLatestFailedRun(owner: string, repo: string, branch?: string): Promise<WorkflowRun> {
    const params = new URLSearchParams({ status: "failure", per_page: "10" });
    if (branch) {
      params.set("branch", branch);
    }
    const data = await this.requestJson<{ workflow_runs: RawWorkflowRun[] }>(
      `/repos/${owner}/${repo}/actions/runs?${params.toString()}`
    );
    if (data.workflow_runs.length > 0) {
      return mapRun(data.workflow_runs[0]);
    }
    if (branch) {
      const fallback = await this.requestJson<{ workflow_runs: RawWorkflowRun[] }>(
        `/repos/${owner}/${repo}/actions/runs?status=failure&per_page=10`
      );
      if (fallback.workflow_runs.length > 0) {
        return mapRun(fallback.workflow_runs[0]);
      }
      throw new Error(`No failed workflow runs found in ${owner}/${repo} (checked branch "${branch}" and repo default).`);
    }
    throw new Error(`No failed workflow runs found in ${owner}/${repo}.`);
  }

  async getRunForPullRequest(owner: string, repo: string, prNumber: number): Promise<WorkflowRun> {
    const pr = await this.requestJson<{ head: { sha: string; ref: string } }>(
      `/repos/${owner}/${repo}/pulls/${prNumber}`
    );
    const data = await this.requestJson<{ workflow_runs: RawWorkflowRun[] }>(
      `/repos/${owner}/${repo}/actions/runs?head_sha=${encodeURIComponent(pr.head.sha)}&per_page=30`
    );
    const failed = data.workflow_runs.find((run) => run.conclusion === "failure" || run.conclusion === "timed_out");
    if (failed) {
      return mapRun(failed);
    }
    throw new Error(`No failed workflow runs found for PR #${prNumber} (${pr.head.sha.slice(0, 7)}) in ${owner}/${repo}.`);
  }

  async getRun(owner: string, repo: string, runId: number): Promise<WorkflowRun> {
    const raw = await this.requestJson<RawWorkflowRun>(`/repos/${owner}/${repo}/actions/runs/${runId}`);
    return mapRun(raw);
  }

  async getRunJobs(owner: string, repo: string, runId: number): Promise<WorkflowJob[]> {
    const data = await this.requestJson<{ jobs: RawWorkflowJob[] }>(
      `/repos/${owner}/${repo}/actions/runs/${runId}/jobs?per_page=100`
    );
    return data.jobs.map(mapJob);
  }

  async getJobLogs(owner: string, repo: string, jobId: number): Promise<string> {
    const url = `${this.baseUrl}/repos/${owner}/${repo}/actions/jobs/${jobId}/logs`;
    const first = await this.fetchImpl(url, {
      headers: this.headers(),
      redirect: "manual"
    });

    if (first.status >= 300 && first.status < 400) {
      const location = first.headers.get("location");
      if (!location) {
        throw new GitHubApiError(`Missing redirect location for job ${jobId} logs.`, first.status, url);
      }
      const redirected = await this.fetchImpl(location);
      if (!redirected.ok) {
        throw new GitHubApiError(`Failed to download redirected logs (${redirected.status}).`, redirected.status, location);
      }
      return await redirected.text();
    }

    if (!first.ok) {
      const hint = this.formatErrorHint(first.status);
      throw new GitHubApiError(`GitHub API ${first.status} fetching job ${jobId} logs.${hint}`, first.status, url);
    }

    return await first.text();
  }

  async getWorkflowFile(
    owner: string,
    repo: string,
    workflowPath: string,
    ref: string,
    cwd: string = process.cwd()
  ): Promise<string | null> {
    const normalizedPath = workflowPath.replace(/^\//, "");
    try {
      const data = await this.requestJson<{ content?: string; encoding?: string }>(
        `/repos/${owner}/${repo}/contents/${normalizedPath}?ref=${encodeURIComponent(ref)}`
      );
      if (data.content && data.encoding === "base64") {
        return Buffer.from(data.content.replace(/\s+/g, ""), "base64").toString("utf8");
      }
    } catch {
      const localRepo = detectLocalGitRepo(cwd);
      if (localRepo && localRepo.owner.toLowerCase() === owner.toLowerCase() && localRepo.repo.toLowerCase() === repo.toLowerCase()) {
        try {
          return readFileSync(resolve(cwd, normalizedPath), "utf8");
        } catch {
          return null;
        }
      }
    }
    return null;
  }
}
