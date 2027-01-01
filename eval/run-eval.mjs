import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeJobLogs } from "../dist/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = resolve(__dirname, ".cache");
const TARGET_RUNS = 200;

const REPOS = [
  "fossasia/visdom",
  "accordproject/apap",
  "scipy/scipy",
  "astropy/astropy",
  "apache/fineract",
  "fossology/fossology",
  "processing/p5.js",
  "AOSSIE-Org/SkillBot",
  "AOSSIE-Org/Gitcord-GithubDiscordBot",
  "mesa/mesa",
  "vitejs/vite",
  "BurntSushi/ripgrep",
  "cli/cli",
  "colinhacks/zod",
  "astral-sh/ruff"
];

function resolveToken() {
  if (process.env.GITHUB_TOKEN || process.env.GH_TOKEN) {
    return (process.env.GITHUB_TOKEN || process.env.GH_TOKEN).trim();
  }
  try {
    return execFileSync("gh", ["auth", "token"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
  } catch {
    return undefined;
  }
}

const token = resolveToken();

function apiHeaders() {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "gh-why-eval/0.1",
    "X-GitHub-Api-Version": "2022-11-28"
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: apiHeaders(), signal: AbortSignal.timeout(12000) });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res.json();
}

async function fetchJobLog(repo, jobId) {
  const url = `https://api.github.com/repos/${repo}/actions/jobs/${jobId}/logs`;
  const first = await fetch(url, {
    headers: apiHeaders(),
    redirect: "manual",
    signal: AbortSignal.timeout(12000)
  });
  if (first.status >= 300 && first.status < 400) {
    const loc = first.headers.get("location");
    if (!loc) {
      throw new Error("missing redirect location");
    }
    const res = await fetch(loc, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) {
      throw new Error(`redirect HTTP ${res.status}`);
    }
    const len = Number(res.headers.get("content-length") ?? "0");
    if (len > 4 * 1024 * 1024) {
      throw new Error(`log too large (${Math.round(len / 1024 / 1024)} MB)`);
    }
    return res.text();
  }
  if (!first.ok) {
    throw new Error(`log HTTP ${first.status}`);
  }
  return first.text();
}

function mapJob(raw) {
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
    steps: (raw.steps ?? []).map((s) => ({
      name: s.name,
      status: s.status,
      conclusion: s.conclusion,
      number: s.number,
      startedAt: s.started_at ?? null,
      completedAt: s.completed_at ?? null
    }))
  };
}

function safeName(repo, jobId) {
  return `${repo.replace("/", "__")}__${jobId}`;
}

async function collectDataset() {
  mkdirSync(CACHE_DIR, { recursive: true });
  const manifestPath = resolve(CACHE_DIR, "manifest.json");
  if (existsSync(manifestPath)) {
    const existing = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (existing.length >= TARGET_RUNS) {
      return existing;
    }
  }

  const samples = [];
  const seenJobs = new Set();
  const perRepoTarget = Math.ceil(TARGET_RUNS / REPOS.length) + 4;
  let skippedNoFailedJob = 0;
  let skippedNoLog = 0;

  for (const repo of REPOS) {
    if (samples.length >= TARGET_RUNS) {
      break;
    }
    process.stdout.write(`Scanning ${repo}... `);
    let repoCount = 0;
    try {
      const data = await fetchJson(
        `https://api.github.com/repos/${repo}/actions/runs?status=failure&per_page=35`
      );
      for (const run of data.workflow_runs ?? []) {
        if (samples.length >= TARGET_RUNS || repoCount >= perRepoTarget) {
          break;
        }
        try {
          const jobsData = await fetchJson(
            `https://api.github.com/repos/${repo}/actions/runs/${run.id}/jobs?per_page=30`
          );
          const failedJob = (jobsData.jobs ?? []).find(
            (j) => j.conclusion === "failure" || j.conclusion === "timed_out"
          );
          if (!failedJob) {
            skippedNoFailedJob++;
            continue;
          }
          if (seenJobs.has(failedJob.id)) {
            continue;
          }
          const key = safeName(repo, failedJob.id);
          const logFile = resolve(CACHE_DIR, `${key}.log`);
          const logText = existsSync(logFile) ? readFileSync(logFile, "utf8") : await fetchJobLog(repo, failedJob.id);
          if (!logText || logText.length < 40) {
            skippedNoLog++;
            continue;
          }
          if (!existsSync(logFile)) {
            writeFileSync(logFile, logText, "utf8");
          }
          seenJobs.add(failedJob.id);
          samples.push({
            repo,
            runId: run.id,
            runUrl: run.html_url,
            workflowName: run.name ?? run.display_title ?? "",
            jobId: failedJob.id,
            job: mapJob(failedJob),
            logFile: `${key}.log`,
            logBytes: logText.length
          });
          repoCount++;
        } catch {
          skippedNoLog++;
        }
      }
    } catch (err) {
      process.stdout.write(`error (${err.message})`);
    }
    process.stdout.write(`${repoCount} runs (total: ${samples.length})\n`);
  }

  writeFileSync(manifestPath, JSON.stringify(samples, null, 2), "utf8");
  writeFileSync(
    resolve(CACHE_DIR, "collection-meta.json"),
    JSON.stringify({ skippedNoFailedJob, skippedNoLog, collected: samples.length }, null, 2),
    "utf8"
  );
  return samples;
}

function classifyStepBucket(stepName) {
  const s = stepName.toLowerCase();
  if (/pytest|python|tox|unittest|hypothesis|scipy|astropy|meson/.test(s)) return "python/test-build";
  if (/gradle|maven|mvn|java|spotless|checkstyle/.test(s)) return "java/gradle-maven";
  if (/cargo|rust|clippy|rustfmt/.test(s)) return "rust/cargo";
  if (/go test|golangci|go build/.test(s)) return "go";
  if (/lint|eslint|prettier|ruff|flake8|mypy|format|black|style|quality|check/.test(s)) return "lint/check";
  if (/tsc|typecheck|type-check|types/.test(s)) return "typescript";
  if (/test|vitest|jest|mocha|playwright|cypress|spec/.test(s)) return "tests";
  if (/build|compile|bundle|webpack|vite|rollup/.test(s)) return "build";
  if (/install|setup|checkout|cache|npm ci|pnpm|pip|conda|poetry|uv/.test(s)) return "install/setup";
  if (/docker|postgres|service|container|smoke/.test(s)) return "docker/infra";
  if (/deploy|release|publish|label|comment|pr |auto/.test(s)) return "automation/meta";
  return "other";
}

function evaluate(samples) {
  const byCategory = {};
  const byRepo = {};
  const genericByStep = {};
  const genericSamples = [];
  let withExitCode = 0;
  let specificCount = 0;
  let nonEmptyRootCause = 0;

  for (const sample of samples) {
    const rawLog = readFileSync(resolve(CACHE_DIR, sample.logFile), "utf8");
    const diagnosis = analyzeJobLogs(rawLog, sample.job, 25);

    byCategory[diagnosis.category] = (byCategory[diagnosis.category] ?? 0) + 1;
    if (!byRepo[sample.repo]) {
      byRepo[sample.repo] = { total: 0, specific: 0, generic: 0 };
    }
    byRepo[sample.repo].total++;
    if (diagnosis.category !== "generic") {
      specificCount++;
      byRepo[sample.repo].specific++;
    } else {
      byRepo[sample.repo].generic++;
      const bucket = classifyStepBucket(diagnosis.failingStepName);
      genericByStep[bucket] = (genericByStep[bucket] ?? 0) + 1;
      if (genericSamples.length < 40) {
        genericSamples.push({
          repo: sample.repo,
          jobId: sample.jobId,
          step: diagnosis.failingStepName,
          bucket,
          exitCode: diagnosis.exitCode,
          lead: (diagnosis.rootCauseLines[0] ?? "").slice(0, 140)
        });
      }
    }

    if (diagnosis.exitCode !== null) {
      withExitCode++;
    }
    if (diagnosis.rootCauseLines.some((l) => l.trim().length > 0)) {
      nonEmptyRootCause++;
    }
  }

  const total = samples.length;
  const pct = (n) => (total === 0 ? 0 : Math.round((n / total) * 1000) / 10);

  return {
    generatedAt: new Date().toISOString(),
    total,
    specificCount,
    specificRate: pct(specificCount),
    genericCount: total - specificCount,
    genericRate: pct(total - specificCount),
    withExitCode,
    exitCodeRate: pct(withExitCode),
    nonEmptyRootCause,
    rootCauseRate: pct(nonEmptyRootCause),
    byCategory,
    genericByStep,
    byRepo,
    genericSamples
  };
}

const outArg = process.argv[2] ?? "results.json";
const samples = await collectDataset();
const summary = evaluate(samples);
const outPath = resolve(__dirname, outArg);
writeFileSync(outPath, JSON.stringify(summary, null, 2), "utf8");

console.log(`\nEvaluated ${summary.total} real failed CI runs`);
console.log(`Specific category: ${summary.specificCount}/${summary.total} (${summary.specificRate}%)`);
console.log(`Generic fallback:  ${summary.genericCount}/${summary.total} (${summary.genericRate}%)`);
console.log(`Exit code found:   ${summary.withExitCode}/${summary.total} (${summary.exitCodeRate}%)`);
console.log(`Root-cause lines:  ${summary.nonEmptyRootCause}/${summary.total} (${summary.rootCauseRate}%)`);
console.log("\nCategories:", summary.byCategory);
console.log("Generic by step bucket:", summary.genericByStep);
console.log(`Saved to ${outPath}`);
