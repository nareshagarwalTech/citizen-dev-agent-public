import { beforeAll, describe, expect, it, vi } from "vitest";
import { createPgliteDb, type Db } from "@/db/client";
import { personaForRole } from "@/lib/personas";
import { allowRate } from "@/lib/rate-limit";
import { citedSources } from "./ask-agent";
import { dismissGroup, fallbackTitle, fileFeedback, groupCounts, groupRequestText, listGroups, receiveFeedback, searchFeedback, turnIntoRequest } from "./feedback";

// No model in unit tests: triage returns nothing, so every item gets a group of its own.
vi.mock("./feedback-agent", () => ({ triageFeedback: vi.fn(async () => null) }));

let db: Db;
beforeAll(async () => {
  db = await createPgliteDb("memory://");
}, 60_000);

describe("feedback intake", () => {
  it("stores feedback with personal details removed and keeps the reply email apart", async () => {
    const row = await receiveFeedback(db, { text: "My quote email never came, call me on 415-555-0134 please.", page: "/quote", kind: "problem", email: "pat@example.com" });
    expect(row.text).not.toContain("415-555-0134");
    expect(row.contactEmail).toBe("pat@example.com");
    expect(row.kind).toBe("problem");
    await fileFeedback(db, row);
  });

  it("refuses secrets and stores nothing", async () => {
    await expect(receiveFeedback(db, { text: "my api key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 fyi", page: "/", kind: "other" })).rejects.toThrow(/passwords or keys/);
  });

  it("falls back to safe values for a bad page or kind", async () => {
    const row = await receiveFeedback(db, { text: "Love the new grading guide, very clear.", page: "javascript:alert(1)", kind: "spam" as never });
    expect(row.page).toBe("/");
    expect(row.kind).toBe("other");
  });

  it("files an item into its own group when there is no model", async () => {
    const row = await receiveFeedback(db, { text: "Please add prepaid shipping labels. Printing is a pain.", page: "/ship", kind: "idea" });
    const groupId = await fileFeedback(db, row);
    const [g] = (await listGroups(db, "open")).filter((x) => x.id === groupId);
    expect(g.title).toBe("Please add prepaid shipping labels.");
    expect(g.items.map((i) => i.id)).toEqual([row.id]);
  });
});

describe("feedback decisions", () => {
  it("lets only the product owner act on a group, and dismissing needs a reason", async () => {
    const row = await receiveFeedback(db, { text: "The colour of the footer is a bit dull.", page: "/", kind: "other" });
    const groupId = await fileFeedback(db, row);
    const dev = personaForRole("developer");
    const po = personaForRole("product_owner");
    await expect(turnIntoRequest(db, dev, groupId)).rejects.toThrow(/Only the product owner/);
    await expect(dismissGroup(db, dev, groupId, "not now")).rejects.toThrow(/Only the product owner/);
    await expect(dismissGroup(db, po, groupId, " ")).rejects.toThrow(/why/);
    await dismissGroup(db, po, groupId, "Brand team owns colours");
    const [g] = (await listGroups(db, "dismissed")).filter((x) => x.id === groupId);
    expect(g.closedNote).toBe("Brand team owns colours");
    expect((await groupCounts(db)).dismissed).toBeGreaterThanOrEqual(1);
    await expect(dismissGroup(db, po, groupId, "again")).rejects.toThrow(/no longer open/);
  });

  it("search for the Ask chat never returns reply emails", async () => {
    const hits = await searchFeedback(db, "quote email");
    expect(hits.length).toBeGreaterThan(0);
    expect(JSON.stringify(hits)).not.toContain("pat@example.com");
  });
});

describe("feedback helpers", () => {
  it("writes a request from a group in the customers' words", () => {
    const text = groupRequestText({ title: "Prepaid labels", summary: "Customers want a label to print." }, [
      { text: "Add prepaid labels", page: "/ship", kind: "idea" },
      { text: "Printing   my own label is hard", page: "/ship", kind: "problem" },
    ]);
    expect(text).toContain("Customer feedback: Prepaid labels");
    expect(text).toContain("2 customers sent feedback");
    expect(text).toContain('"Printing my own label is hard" (on /ship, sent as problem)');
  });

  it("caps the quotes at ten", () => {
    const items = Array.from({ length: 12 }, (_, i) => ({ text: `item ${i}`, page: "/", kind: "idea" as const }));
    expect(groupRequestText({ title: "t", summary: "" }, items)).toContain("…and 2 more.");
  });

  it("titles from the first sentence, shortened", () => {
    expect(fallbackTitle("Too slow. Please fix.")).toBe("Too slow.");
    expect(fallbackTitle("x".repeat(100))).toHaveLength(68);
  });
});

describe("Ask citations", () => {
  it("keeps knowledge sections only when cited, and all requests and feedback", () => {
    const sources = [
      { kind: "kb" as const, id: "pricing#quotes", label: "Quotes" },
      { kind: "kb" as const, id: "faq#ship", label: "Shipping" },
      { kind: "request" as const, id: "r1", label: "GH-1" },
      { kind: "feedback" as const, id: "g1", label: "Feedback" },
    ];
    expect(citedSources("Quotes last 7 days [kb:pricing#quotes].", sources).map((s) => s.id)).toEqual(["pricing#quotes", "r1", "g1"]);
  });

  // Eval ask-grade-b (2026-12-04): the answer cited [kb:domain.grading], the document, and every source was dropped.
  it("counts a whole-document citation for the sections of that document, and no others", () => {
    const sources = [
      { kind: "kb" as const, id: "domain.grading#grade-scale", label: "Grade scale" },
      { kind: "kb" as const, id: "domain.grading#multipliers", label: "Multipliers" },
      { kind: "kb" as const, id: "domain.grading-history#notes", label: "Similar prefix, different doc" },
      { kind: "kb" as const, id: "faq#ship", label: "Shipping" },
    ];
    expect(citedSources("Grade B is light wear [kb:domain.grading].", sources).map((s) => s.id)).toEqual([
      "domain.grading#grade-scale",
      "domain.grading#multipliers",
    ]);
  });
});

describe("rate limit", () => {
  it("allows up to the limit per window, then resets", () => {
    const t = 1_000_000;
    expect([1, 2, 3].map(() => allowRate("t:a", 2, 60_000, t))).toEqual([true, true, false]);
    expect(allowRate("t:b", 2, 60_000, t)).toBe(true);
    expect(allowRate("t:a", 2, 60_000, t + 60_001)).toBe(true);
  });
});
