import { describe, expect, it } from "vitest";
import { matchJobContext, parseWorkflowYaml } from "../src/workflow.js";
import type { WorkflowJob } from "../src/types.js";

const SAMPLE_WORKFLOW = `
name: CI
env:
  NODE_ENV: test
jobs:
  test:
    name: Test (\${{ matrix.os }}, node \${{ matrix.node }})
    runs-on: \${{ matrix.os }}
    strategy:
      matrix:
        os: [ubuntu-latest, macos-latest]
        node: ["20", "22"]
        exclude:
          - os: macos-latest
            node: "20"
    env:
      API_URL: \${{ secrets.API_URL }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: \${{ matrix.node }}
      - uses: pnpm/action-setup@v4
        with:
          version: "9"
      - name: Run unit tests
        working-directory: packages/core
        env:
          TEST_MODE: strict
        run: pnpm test
`;

function makeJob(name: string): WorkflowJob {
  return {
    id: 1,
    runId: 100,
    name,
    status: "completed",
    conclusion: "failure",
    htmlUrl: "https://github.com/acme/web/actions/runs/100/job/1",
    runnerName: "GitHub Actions 1",
    runnerOs: "Linux",
    labels: ["ubuntu-latest"],
    startedAt: null,
    completedAt: null,
    steps: [{ name: "Run unit tests", status: "completed", conclusion: "failure", number: 4, startedAt: null, completedAt: null }]
  };
}

describe("parseWorkflowYaml", () => {
  it("expands matrix and applies excludes", () => {
    const parsed = parseWorkflowYaml(SAMPLE_WORKFLOW);
    expect(parsed.jobs.test.matrix).toHaveLength(3);
    expect(parsed.jobs.test.matrix).toContainEqual({ os: "ubuntu-latest", node: "20" });
    expect(parsed.jobs.test.matrix).not.toContainEqual({ os: "macos-latest", node: "20" });
  });
});

describe("matchJobContext", () => {
  it("resolves matrix name, tool versions, env, working directory, and secret refs", () => {
    const parsed = parseWorkflowYaml(SAMPLE_WORKFLOW);
    const context = matchJobContext(parsed, makeJob("Test (ubuntu-latest, node 20)"), "Run unit tests");

    expect(context).not.toBeNull();
    expect(context?.jobKey).toBe("test");
    expect(context?.runsOn).toEqual(["ubuntu-latest"]);
    expect(context?.matrixValues).toEqual({ os: "ubuntu-latest", node: "20" });
    expect(context?.tools).toEqual([
      { tool: "node", version: "20", source: "actions/setup-node@v4" },
      { tool: "pnpm", version: "9", source: "pnpm/action-setup@v4" }
    ]);
    expect(context?.workingDirectory).toBe("packages/core");
    expect(context?.env.NODE_ENV).toBe("test");
    expect(context?.env.TEST_MODE).toBe("strict");
    expect(context?.secretRefs).toEqual(["API_URL"]);
    expect(context?.failingStepDef?.run).toBe("pnpm test");
  });

  it("extracts python and java setup versions", () => {
    const yaml = `
name: Backend
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/setup-python@v5
        with:
          python-version: "3.12"
      - uses: actions/setup-java@v4
        with:
          java-version: "21"
      - name: Pytest
        run: pytest -q
`;
    const parsed = parseWorkflowYaml(yaml);
    const context = matchJobContext(parsed, makeJob("check"), "Pytest");
    expect(context?.tools).toEqual([
      { tool: "python", version: "3.12", source: "actions/setup-python@v5" },
      { tool: "java", version: "21", source: "actions/setup-java@v4" }
    ]);
  });

  it("matches unnamed run steps against GitHub auto-generated Run <cmd> labels", () => {
    const yaml = `
name: CI
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: |
          npm run typecheck
          npm test
`;
    const parsed = parseWorkflowYaml(yaml);
    const context = matchJobContext(parsed, makeJob("test"), "Run npm run typecheck");
    expect(context?.failingStepDef?.run).toContain("npm run typecheck");
    expect(context?.failingStepDef?.run).toContain("npm test");
  });
});
