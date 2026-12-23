import { describe, expect, it } from "vitest";
import { deployState, failedStepLog, mergeRefusal, reportFromLog } from "./github";

const LOG = [
  "2026-12-03T18:48:00.3854048Z ##[group]Run npm ci",
  "2026-12-03T18:48:00.3898769Z ##[endgroup]",
  "2026-12-03T18:48:10.0000000Z added 600 packages",
  "2026-12-03T18:48:14.6466180Z ##[group]Run npm run format:check",
  "2026-12-03T18:48:14.6466540Z npm run format:check",
  "2026-12-03T18:48:14.6501245Z shell: /usr/bin/bash -e {0}",
  "2026-12-03T18:48:14.6501523Z ##[endgroup]",
  "2026-12-03T18:48:14.7591608Z > prettier --check .",
  "2026-12-03T18:48:15.8722240Z \u001b[33m[warn]\u001b[39m src/lib/env.ts",
  "2026-12-03T18:48:18.5801307Z [warn] Code style issues found in 1 file.",
  "2026-12-03T18:48:18.6149192Z ##[error]Process completed with exit code 1.",
  "2026-12-03T18:48:18.6316515Z Post job cleanup.",
  "2026-12-03T18:48:18.7380381Z [command]/usr/bin/git version",
].join("\n");

describe("failed step log", () => {
  it("keeps only the failing step's output, without timestamps, colours, header or cleanup", () => {
    expect(failedStepLog(LOG)).toEqual([
      "> prettier --check .",
      "[warn] src/lib/env.ts",
      "[warn] Code style issues found in 1 file.",
      "Error: Process completed with exit code 1.",
    ]);
  });

  it("keeps the last lines of a long step", () => {
    const long = ["##[group]Run npm test", "##[endgroup]", ...Array.from({ length: 100 }, (_, i) => `line ${i}`), "##[error]boom"].join("\n");
    const out = failedStepLog(long, 5);
    expect(out).toEqual(["line 96", "line 97", "line 98", "line 99", "Error: boom"]);
  });
});

describe("merge refusals", () => {
  it("names the token permission when GitHub forbids the merge", () => {
    expect(mergeRefusal(403, "Resource not accessible by personal access token")).toMatch(/Contents: read and write/);
  });
  it("explains checks and conflicts in plain words", () => {
    expect(mergeRefusal(405, "Required status check is expected")).toMatch(/required check/);
    expect(mergeRefusal(409, "Head branch was modified")).toMatch(/conflicts with main/);
  });
});

describe("production deploy state", () => {
  it("maps the Vercel commit status", () => {
    expect(deployState("success").state).toBe("live");
    expect(deployState("pending").state).toBe("deploying");
    expect(deployState("failure").state).toBe("failed");
    expect(deployState(undefined).state).toBe("unknown");
  });
});

describe("reportFromLog", () => {
  it("reads the metrics notice and a multi-line stop warning from a job log", () => {
    const log = [
      "2026-12-04T03:08:50.7390630Z ##[notice]{\"status\":\"needs_clarification\",\"costUsd\":0.038,\"turns\":9}",
      "2026-12-04T03:08:50.7410669Z ##[warning]Which year does the offer window apply to?",
      "- No suspicious instructions found.",
      "2026-12-04T03:08:50.7474256Z ##[group]Run {",
    ].join("\n");
    const r = reportFromLog(log);
    expect(r.metrics).toMatchObject({ status: "needs_clarification", costUsd: 0.038, turns: 9 });
    expect(r.stopReason).toBe("Which year does the offer window apply to?\n- No suspicious instructions found.");
  });

  it("finds nothing in a log without them", () => {
    expect(reportFromLog("2026-12-04T03:08:50Z hello")).toEqual({ stopReason: null, metrics: null });
  });
});
