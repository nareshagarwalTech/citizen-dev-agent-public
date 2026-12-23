import { describe, expect, it } from "vitest";
import { STEPS } from "@/lib/architecture";
import { AGENT_HOOD, BUILD_HOOD, EVENT_HOOD } from "@/lib/trace-hood";
import { appPathAllowed, codeFiles, findSymbol, parseCodeRef, readCode, searchCode, verifyCodeRef } from "./code-reader";

/** Names in the reference that live outside this repo's code (SDK calls). */
const EXTERNAL = new Set(["query"]);

const refs = [
  ...Object.values(AGENT_HOOD).flatMap((h) => h.code),
  ...BUILD_HOOD.code,
  ...Object.values(EVENT_HOOD).flatMap((h) => h.code),
  ...STEPS.flatMap((s) => s.code),
];

describe("code reader: Ask reads the platform's real source", () => {
  it("indexes the console, runner and kb package from source", () => {
    const paths = codeFiles().map((f) => f.path);
    expect(paths).toEqual(expect.arrayContaining(["packages/runner/src/agent.ts", "apps/console/src/server/story-agent.ts", "packages/kb/src/index.ts"]));
    expect(paths.some((p) => p.endsWith(".test.ts"))).toBe(false);
    const run = findSymbol("runAgentTurn");
    expect(run?.file.path).toBe("packages/runner/src/agent.ts");
    expect(run?.file.text.split("\n")[run.symbol.line - 1]).toContain("runAgentTurn");
  });

  it("every file and function the technical reference names exists in the code", () => {
    const problems = refs
      .map(verifyCodeRef)
      .map((v) => ({ ...v, missing: v.missing.filter((n) => !EXTERNAL.has(n)) }))
      .filter((v) => !v.exists || v.missing.length)
      .map((v) => `${v.exists ? "" : "NO FILE "}${v.path}: ${v.missing.join(", ")}`);
    expect(problems).toEqual([]);
  });

  it("line references still point inside their file", () => {
    for (const r of refs) {
      const { path, line } = parseCodeRef(r);
      if (!line) continue;
      const f = codeFiles().find((x) => x.path === path);
      expect([r, !!f && line <= f.lines]).toEqual([r, true]);
    }
  });

  it("parses reference lines", () => {
    expect(parseCodeRef("packages/runner/src/run.ts:111 (the runner's own check)")).toMatchObject({ path: "packages/runner/src/run.ts", line: 111 });
    expect(parseCodeRef("apps/console/src/lib/workflow.ts · APPROVAL_RULES, can()").names.sort()).toEqual(["APPROVAL_RULES", "can"]);
    expect(parseCodeRef("x.ts · createEventSink(): events.jsonl + POST /api/runs/{id}/events (Bearer token)").names).toEqual(["createEventSink"]);
  });

  it("reads a function's real source with line numbers", async () => {
    const r = await readCode({ symbol: "buildTaskPrompt" });
    const res = r.result as { path: string; code: string };
    expect(res.path).toBe("packages/runner/src/prompt.ts");
    expect(res.code).toMatch(/^\d+ {2}.*buildTaskPrompt/m);
    expect(r.sources[0].href).toContain("packages/runner/src/prompt.ts#L");
  });

  it("finds code by words and outlines a file", async () => {
    expect(searchCode("dispatch to github").map((h) => h.symbol.name)).toContain("dispatchToGithub");
    const outline = (await readCode({ path: "packages/runner/src/gates.ts" })).result as { symbols: Array<{ name: string }> };
    expect(outline.symbols.map((s) => s.name)).toContain("runGates");
  });

  it("only reads agent configuration and source from the client repo, never secrets", () => {
    expect(appPathAllowed("abc-marketplace/.claude/hooks/policy.mjs")).toBe(true);
    expect(appPathAllowed("abc-marketplace/CLAUDE.md")).toBe(true);
    expect(appPathAllowed("abc-marketplace/.env.local")).toBe(false);
    expect(appPathAllowed("abc-marketplace/src/../.env")).toBe(false);
    expect(appPathAllowed("abc-marketplace/.claude/settings.local.json")).toBe(false);
  });
});
