import { describe, expect, it, vi } from "vitest";
import {
  GitHubApiError,
  GitHubClient,
  parseGitRemoteUrl,
  parseRepoSlug,
  parseRunTarget
} from "../src/github.js";

describe("parseRepoSlug", () => {
  it("parses valid owner/repo strings", () => {
    expect(parseRepoSlug("Vansh-Pathak-24/gh-why")).toEqual({
      owner: "Vansh-Pathak-24",
      repo: "gh-why"
    });
    expect(parseRepoSlug("octocat/hello-world.git")).toEqual({
      owner: "octocat",
      repo: "hello-world"
    });
  });

  it("rejects malformed slugs", () => {
    expect(() => parseRepoSlug("invalid")).toThrow(/Invalid repository format/);
    expect(() => parseRepoSlug("a/b/c")).toThrow(/Invalid repository format/);
  });
});

describe("parseGitRemoteUrl", () => {
  it("parses ssh and https remotes", () => {
    expect(parseGitRemoteUrl("git@github.com:Vansh-Pathak-24/gh-why.git")).toEqual({
      owner: "Vansh-Pathak-24",
      repo: "gh-why"
    });
    expect(parseGitRemoteUrl("ssh://git@github.com/Vansh-Pathak-24/gh-why.git")).toEqual({
      owner: "Vansh-Pathak-24",
      repo: "gh-why"
    });
    expect(parseGitRemoteUrl("https://github.com/fossasia/visdom.git")).toEqual({
      owner: "fossasia",
      repo: "visdom"
    });
    expect(parseGitRemoteUrl("https://github.com/scipy/scipy/")).toEqual({
      owner: "scipy",
      repo: "scipy"
    });
  });

  it("returns null for unknown formats", () => {
    expect(parseGitRemoteUrl("file:///tmp/repo")).toBeNull();
  });
});

describe("parseRunTarget", () => {
  it("parses run URL", () => {
    expect(parseRunTarget("https://github.com/acme/web/actions/runs/123456")).toEqual({
      kind: "run",
      owner: "acme",
      repo: "web",
      runId: 123456
    });
  });

  it("parses job URL", () => {
    expect(parseRunTarget("https://github.com/acme/web/actions/runs/123456/job/7890")).toEqual({
      kind: "job",
      owner: "acme",
      repo: "web",
      runId: 123456,
      jobId: 7890
    });
  });

  it("parses PR URL", () => {
    expect(parseRunTarget("https://github.com/acme/web/pull/42")).toEqual({
      kind: "pr",
      owner: "acme",
      repo: "web",
      prNumber: 42
    });
  });

  it("parses numeric run ID with repo override", () => {
    expect(parseRunTarget("987654", "acme/web")).toEqual({
      kind: "run",
      owner: "acme",
      repo: "web",
      runId: 987654
    });
  });

  it("builds latest target when no input is given", () => {
    expect(parseRunTarget(undefined, "acme/web", "feat/ci")).toEqual({
      kind: "latest",
      owner: "acme",
      repo: "web",
      branch: "feat/ci"
    });
  });

  it("throws on unrecognized input", () => {
    expect(() => parseRunTarget("not-a-valid-target")).toThrow(/Unrecognized target/);
  });
});

describe("GitHubClient", () => {
  it("handles 302 redirect for job logs", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "https://logs.example.com/job-1.txt" }
        })
      )
      .mockResolvedValueOnce(new Response("2026-12-30T10:00:00Z error line\n", { status: 200 }));

    const client = new GitHubClient({ token: "tok", fetchImpl: fetchMock as typeof fetch });
    const logs = await client.getJobLogs("acme", "web", 1);

    expect(logs).toContain("error line");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe("https://logs.example.com/job-1.txt");
  });

  it("throws GitHubApiError with helpful hint on 403", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("forbidden", { status: 403 }));
    const client = new GitHubClient({ fetchImpl: fetchMock as typeof fetch });

    await expect(client.getRun("acme", "web", 10)).rejects.toBeInstanceOf(GitHubApiError);
  });

  it("decodes base64 workflow files", async () => {
    const yamlContent = "name: CI\non: push\n";
    const encoded = Buffer.from(yamlContent, "utf8").toString("base64");
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ content: encoded, encoding: "base64" }), { status: 200 })
    );
    const client = new GitHubClient({ fetchImpl: fetchMock as typeof fetch });

    const result = await client.getWorkflowFile("acme", "web", ".github/workflows/ci.yml", "main");
    expect(result).toBe(yamlContent);
  });

  it("finds failed run for a pull request head sha", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ head: { sha: "abc1234567", ref: "fix/bug" } }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            workflow_runs: [
              {
                id: 55,
                name: "CI",
                display_title: "Fix bug",
                status: "completed",
                conclusion: "failure",
                head_branch: "fix/bug",
                head_sha: "abc1234567",
                event: "pull_request",
                path: ".github/workflows/ci.yml",
                html_url: "https://github.com/acme/web/actions/runs/55",
                created_at: "2026-12-30T10:00:00Z",
                updated_at: "2026-12-30T10:02:00Z",
                run_number: 12,
                run_attempt: 1
              }
            ]
          }),
          { status: 200 }
        )
      );

    const client = new GitHubClient({ fetchImpl: fetchMock as typeof fetch });
    const run = await client.getRunForPullRequest("acme", "web", 42);
    expect(run.id).toBe(55);
    expect(run.conclusion).toBe("failure");
  });
});
