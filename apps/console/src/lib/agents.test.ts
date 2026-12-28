import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { ALLOWED_TOOLS } from "@cda/runner/limits";
import { describe, expect, it } from "vitest";
import { appHooks, liveGuardrails } from "@/server/agent-catalog";
import { TOOL_DEFS } from "@/server/ask-tools";
import { verifyCodeRef } from "@/server/code-reader";
import { AGENTS, EVERY_AGENT } from "./agents";
import { MODEL_CALLS } from "./model-calls";

const ROOT = path.resolve(process.cwd(), "../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const SERVER = "apps/console/src/server";
const callers = readdirSync(path.join(ROOT, SERVER))
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
  .map((f) => ({ file: `${SERVER}/${f}`, text: read(`${SERVER}/${f}`) }))
  .filter((f) => f.text.includes("new Anthropic("));
const agent = (id: string) => AGENTS.find((a) => a.id === id)!;
const rules = [...EVERY_AGENT, ...AGENTS.flatMap((a) => a.guardrails)];

describe("the agent catalog", () => {
  it("lists every file that calls the model, and no other", () => {
    const listed = AGENTS.filter((a) => a.kind === "llm").map((a) => a.code.split(",")[0]);
    expect(listed.sort()).toEqual(callers.map((c) => c.file).sort());
    expect(AGENTS.flatMap((a) => a.call ?? []).sort()).toEqual(Object.keys(MODEL_CALLS).sort());
  });

  it("records the calls of every agent that calls the model", () => {
    for (const a of AGENTS.filter((x) => x.kind === "llm")) {
      const text = callers.find((c) => c.file === a.code.split(",")[0])!.text;
      expect(text.match(/recordCall\(db, ["`]([\w-]+)/)?.[1], a.id).toBe(a.loggedAs);
    }
  });

  it("gives tools only to the agents that list them", () => {
    for (const a of AGENTS.filter((x) => x.kind === "llm")) {
      const text = callers.find((c) => c.file === a.code.split(",")[0])!.text;
      expect(/\btools:/.test(text), a.id).toBe(a.tools.length > 0);
    }
    expect(agent("build").tools).toEqual(ALLOWED_TOOLS);
  });

  it("lists the tools the Ask agent really has", () => {
    expect([...agent("ask").tools].sort()).toEqual(TOOL_DEFS.map((t) => t.name).sort());
  });

  it("gives the knowledge server only the tools listed", () => {
    const tools = [...read("packages/kb/src/mcp-server.ts").matchAll(/registerTool\(\s*"(\w+)"/g)].map((m) => m[1]);
    expect(tools).toEqual(agent("kb-mcp").tools);
  });

  it("names code that exists for every enforced guardrail", () => {
    for (const g of rules) {
      expect(Boolean(g.code), g.rule).toBe(g.level === "enforced");
      if (!g.code) continue;
      const ref = verifyCodeRef(g.code);
      expect(ref.exists, g.code).toBe(true);
      expect(ref.missing, g.code).toEqual([]);
      // The reader takes app repo paths on trust, so those must say which hook the page checks.
      if (ref.path.startsWith("abc-marketplace/")) expect(g.hook, g.rule).toBeTruthy();
      else expect(ref.found.length, g.code).toBeGreaterThan(0);
    }
  });

  it("names tests that exist", () => {
    for (const g of rules.filter((x) => x.test)) {
      const [file, title] = g.test!.split(" · ");
      expect(existsSync(path.join(ROOT, file)), file).toBe(true);
      expect(read(file).replaceAll("\\", ""), g.test).toContain(title);
    }
  });
});

describe("the build agent's hooks", () => {
  const hook = (script: string, matcher?: string) => [{ matcher, hooks: [{ type: "command", command: `node .claude/hooks/${script}` }] }];
  const repo = (hooks: unknown, policy = "export const PROTECTED_PATHS = [];\nexport const ALLOWED_COMMANDS = [];") => async (p: string) =>
    p.endsWith("settings.json") ? JSON.stringify({ hooks }) : policy;
  const guard = agent("build").guardrails.filter((g) => g.hook === "PreToolUse");

  it("are shown as enforced only while the app's repository switches them on", async () => {
    const on = await appHooks(repo({ PreToolUse: hook("guard.mjs", "Edit|Write|Bash"), Stop: hook("stop-gate.mjs") }));
    expect(on).toEqual({ PreToolUse: true, Stop: true });
    expect(liveGuardrails(guard, on).every((g) => g.level === "enforced")).toBe(true);

    const partly = await appHooks(repo({ PreToolUse: hook("guard.mjs", "Bash") }));
    expect(partly).toEqual({ PreToolUse: false, Stop: false });
    expect(liveGuardrails(guard, partly).every((g) => g.level === "missing")).toBe(true);
  });

  it("are shown as unchecked when the app's repository can't be read", async () => {
    const hooks = await appHooks(async () => {
      throw new Error("offline");
    });
    expect(hooks).toBeNull();
    expect(liveGuardrails(guard, hooks).every((g) => g.level === "unchecked")).toBe(true);
  });
});
