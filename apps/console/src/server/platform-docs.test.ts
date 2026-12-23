import { describe, expect, it } from "vitest";
import { TOOL_DEFS, TOOL_INPUTS } from "./ask-tools";
import { PLATFORM_DOC_MAX, platformDocs, searchPlatformDocs } from "./platform-docs";

const top = (q: string) => searchPlatformDocs(q, 4).map((d) => d.id);

describe("platform technical reference for Ask", () => {
  it("covers every pipeline step, agent, call and the gaps", () => {
    const ids = platformDocs().map((d) => d.id);
    expect(ids).toEqual(expect.arrayContaining(["facts", "gaps", "platform", "step:build", "agent:story", "call:build", "call:story", "event:approved_story"]));
    expect(new Set(ids).size).toBe(ids.length);
    for (const d of platformDocs()) expect([d.id, d.text.length > 20 && d.href.startsWith("/architecture")]).toEqual([d.id, true]);
  });

  it("finds the right section for typical architect questions", () => {
    expect(top("what exactly is sent to the model by the story agent")).toContain("call:story");
    expect(top("how is the build agent triggered and what hooks run")).toContain("call:build");
    expect(top("what is not built, known gaps")[0]).toBe("gaps");
    expect(top("how much did GH-37 cost")).toContain("facts");
    expect(top("where is the tech chat knowledge base stored")[0]).toBe("ask-sources");
    expect(top("difference between product knowledge store and tech knowledge store")).toContain("ask-sources");
    expect(top("hybrid search reciprocal rank fusion rerank").some((id) => id.includes("retrieval"))).toBe(true);
  });

  it("every entry fits in what the tool returns, so no section is cut off", () => {
    for (const d of platformDocs()) expect([d.id, d.text.length <= PLATFORM_DOC_MAX]).toEqual([d.id, true]);
    expect(platformDocs().find((d) => d.id === "call:build")?.text).toContain("CDA_MODEL");
  });

  it("returns nothing for an empty query", () => expect(searchPlatformDocs("the and of")).toEqual([]));

  it("is registered as an Ask tool with validated input", () => {
    expect(TOOL_DEFS.map((t) => t.name)).toContain("platform_architecture");
    expect(TOOL_INPUTS.platform_architecture.safeParse({ query: "x" }).success).toBe(false);
  });
});
