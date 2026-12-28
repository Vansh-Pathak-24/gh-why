import { describe, expect, it } from "vitest";
import { parseCliArgs } from "../src/cli-args.js";

describe("parseCliArgs", () => {
  it("returns defaults with no arguments", () => {
    expect(parseCliArgs([])).toEqual({
      target: undefined,
      repo: undefined,
      branch: undefined,
      job: undefined,
      run: false,
      json: false,
      noEnv: false,
      lines: 25,
      help: false,
      version: false
    });
  });

  it("parses positional target and flags", () => {
    const parsed = parseCliArgs([
      "https://github.com/acme/web/actions/runs/42",
      "--repo=acme/web",
      "-b",
      "main",
      "-j",
      "test",
      "--lines",
      "40",
      "--json",
      "--no-env",
      "--run"
    ]);
    expect(parsed.target).toBe("https://github.com/acme/web/actions/runs/42");
    expect(parsed.repo).toBe("acme/web");
    expect(parsed.branch).toBe("main");
    expect(parsed.job).toBe("test");
    expect(parsed.lines).toBe(40);
    expect(parsed.json).toBe(true);
    expect(parsed.noEnv).toBe(true);
    expect(parsed.run).toBe(true);
  });

  it("rejects unknown flags and invalid lines", () => {
    expect(() => parseCliArgs(["--wat"])).toThrow(/Unknown flag/);
    expect(() => parseCliArgs(["--lines", "0"])).toThrow(/Invalid value/);
    expect(() => parseCliArgs(["one", "two"])).toThrow(/Expected at most one target/);
  });
});
