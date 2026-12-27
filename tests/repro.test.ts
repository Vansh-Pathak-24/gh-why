import { describe, expect, it } from "vitest";
import { buildReproPlan } from "../src/repro.js";
import type { LocalEnvSnapshot, MatchedJobContext } from "../src/types.js";

const localEnv: LocalEnvSnapshot = {
  os: "darwin",
  arch: "arm64",
  platformLabel: "darwin-arm64",
  toolVersions: {},
  envKeys: ["PATH"],
  dotEnvKeys: []
};

describe("buildReproPlan", () => {
  it("builds shell script with working dir, safe env vars, and commands", () => {
    const context: MatchedJobContext = {
      jobKey: "test",
      jobName: "test",
      runsOn: ["ubuntu-latest"],
      matrixValues: { target: "unit" },
      env: {
        NODE_ENV: "test",
        GREETING: "hello world",
        SECRET_TOKEN: "${{ secrets.API_TOKEN }}"
      },
      tools: [],
      secretRefs: ["API_TOKEN"],
      envRefs: [],
      workingDirectory: "packages/my app",
      failingStepDef: {
        name: "Run tests",
        run: "npm run test:${{ matrix.target }}\nnpm run lint"
      }
    };

    const plan = buildReproPlan(context, "Run tests", localEnv);
    expect(plan.canRunAutomatically).toBe(true);
    expect(plan.commands).toEqual(["npm run test:unit", "npm run lint"]);
    expect(plan.shellScript).toContain("cd 'packages/my app'");
    expect(plan.shellScript).toContain("export NODE_ENV=test");
    expect(plan.shellScript).toContain("export GREETING='hello world'");
    expect(plan.shellScript).not.toContain("SECRET_TOKEN");
    expect(plan.warnings.some((w) => w.includes("SECRET_TOKEN"))).toBe(true);
    expect(plan.warnings.some((w) => w.includes("API_TOKEN"))).toBe(true);
  });

  it("disables automatic run when failing step is an action", () => {
    const context: MatchedJobContext = {
      jobKey: "lint",
      jobName: "lint",
      runsOn: ["ubuntu-latest"],
      matrixValues: {},
      env: {},
      tools: [],
      secretRefs: [],
      envRefs: [],
      failingStepDef: {
        name: "Check formatting",
        uses: "actions/example@v1"
      }
    };

    const plan = buildReproPlan(context, "Check formatting", localEnv);
    expect(plan.canRunAutomatically).toBe(false);
    expect(plan.commands).toEqual([]);
    expect(plan.warnings[0]).toContain("actions/example@v1");
  });
});
