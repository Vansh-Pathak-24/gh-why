import { describe, expect, it } from "vitest";
import { diffEnvironment, normalizeOsFamily } from "../src/env-diff.js";
import type { LocalEnvSnapshot, MatchedJobContext, WorkflowJob } from "../src/types.js";

const baseJob: WorkflowJob = {
  id: 1,
  runId: 10,
  name: "test",
  status: "completed",
  conclusion: "failure",
  htmlUrl: "https://github.com/acme/app/actions/runs/10/job/1",
  runnerName: "runner",
  runnerOs: "Linux",
  labels: ["ubuntu-latest"],
  startedAt: null,
  completedAt: null,
  steps: []
};

const baseLocal: LocalEnvSnapshot = {
  os: "darwin",
  arch: "arm64",
  platformLabel: "darwin-arm64",
  toolVersions: { node: "22.12.0", python: "3.11.4" },
  envKeys: ["HOME", "PATH"],
  dotEnvKeys: ["LOCAL_ONLY"]
};

const baseContext: MatchedJobContext = {
  jobKey: "test",
  jobName: "test",
  runsOn: ["ubuntu-latest"],
  matrixValues: {},
  env: {},
  tools: [
    { tool: "node", version: "20", source: "actions/setup-node@v4" },
    { tool: "python", version: "3.12", source: "actions/setup-python@v5" }
  ],
  secretRefs: ["API_KEY", "LOCAL_ONLY"],
  envRefs: [],
  failingStepDef: null
};

describe("normalizeOsFamily", () => {
  it("maps runner labels and node platforms", () => {
    expect(normalizeOsFamily("ubuntu-latest")).toBe("linux");
    expect(normalizeOsFamily("darwin")).toBe("macos");
    expect(normalizeOsFamily("windows-2022")).toBe("windows");
    expect(normalizeOsFamily("custom-box")).toBe("unknown");
  });
});

describe("diffEnvironment", () => {
  it("reports OS, major/minor tool mismatches, and missing secrets", () => {
    const mismatches = diffEnvironment(baseJob, baseContext, baseLocal);

    expect(mismatches.find((m) => m.field === "os")?.severity).toBe("medium");
    expect(mismatches.find((m) => m.field === "node version")?.severity).toBe("high");
    expect(mismatches.find((m) => m.field === "python version")?.severity).toBe("medium");
    expect(mismatches.find((m) => m.field === "secret:API_KEY")).toBeDefined();
    expect(mismatches.find((m) => m.field === "secret:LOCAL_ONLY")).toBeUndefined();
  });

  it("reports missing local tool installations", () => {
    const local: LocalEnvSnapshot = {
      ...baseLocal,
      os: "linux",
      platformLabel: "linux-x64",
      toolVersions: { node: null }
    };
    const context: MatchedJobContext = {
      ...baseContext,
      tools: [{ tool: "node", version: "20", source: "actions/setup-node@v4" }],
      secretRefs: []
    };
    const mismatches = diffEnvironment(baseJob, context, local);
    expect(mismatches).toHaveLength(1);
    expect(mismatches[0].localValue).toBe("not installed");
    expect(mismatches[0].severity).toBe("high");
  });
});
