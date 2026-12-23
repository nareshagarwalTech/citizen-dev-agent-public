import { describe, expect, it } from "vitest";
import { navFor } from "@/components/nav-links";
import { toolLabel } from "./ask-agent";
import { callDetail, emit, note, runLive, step, withPrefix, type LiveEvent } from "./live";

function collect() {
  const events: LiveEvent[] = [];
  return { events, send: (e: LiveEvent) => void events.push(e) };
}

describe("live steps", () => {
  it("does nothing without a listener", async () => {
    expect(await step("work", async () => 42)).toBe(42);
    expect(() => emit({ type: "answer", text: "x" })).not.toThrow();
  });

  it("reports running then done, with the detail, through nested calls", async () => {
    const { events, send } = collect();
    await runLive(send, async () => {
      await step("outer", async () => step("inner", async () => 3, (n) => `${n} found`));
    });
    expect(events.map((e) => (e.type === "step" ? `${e.label}:${e.status}:${e.detail ?? ""}` : e.type))).toEqual([
      "outer:running:",
      "inner:running:",
      "inner:done:3 found",
      "outer:done:",
    ]);
  });

  it("marks a failed step and rethrows the error", async () => {
    const { events, send } = collect();
    await expect(runLive(send, () => step("boom", async () => Promise.reject(new Error("no key"))))).rejects.toThrow("no key");
    expect(events.at(-1)).toMatchObject({ type: "step", status: "failed", detail: "no key" });
  });

  it("prefixes parallel work so it stays readable", async () => {
    const { events, send } = collect();
    await runLive(send, () => Promise.all([1, 2].map((i) => withPrefix(`Part ${i} · `, async () => note("Drafting")))));
    expect(events.map((e) => (e.type === "step" ? e.label : ""))).toEqual(["Part 1 · Drafting", "Part 2 · Drafting"]);
  });

  it("describes a model call with tokens, cache and cost", () => {
    const detail = callDetail("claude-haiku-5-5", { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 4000 }, Date.now());
    expect(detail).toMatch(/^Haiku 5\.5 · 5,000 in \(4,000 cached\) · 200 out · \$0\.0002 · \d+\.\ds$/);
  });
});

describe("Ask lookup labels", () => {
  it("says what each lookup does in words", () => {
    expect(toolLabel("search_knowledge", { query: "trade-in pricing" })).toBe("Searching the knowledge base for “trade-in pricing”");
    expect(toolLabel("find_requests", { text: "quote", stage: "qa" })).toBe("Looking through the board for “quote” in qa");
    expect(toolLabel("get_request", { key: "GH-14" })).toBe("Opening request GH-14");
    expect(toolLabel("mystery", {})).toBe("Running mystery");
  });
});

describe("menu by role", () => {
  const labels = (role: Parameters<typeof navFor>[0]) => navFor(role).flatMap((g) => g.items.map((i) => i.label));
  it("keeps a requester's menu short", () => {
    expect(labels("requester")).toEqual(["Board", "My queue", "Blueprint", "Knowledge"]);
  });
  it("gives the product owner the feedback inbox", () => {
    expect(labels("product_owner")).toContain("Feedback");
    expect(labels("tech_lead")).not.toContain("Feedback");
  });
  it("shows only what everyone sees before the role is known", () => {
    expect(labels(null)).toEqual(labels("requester"));
  });
});
