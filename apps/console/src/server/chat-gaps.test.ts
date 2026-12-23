import { describe, expect, it } from "vitest";
import { gapRequestText, groupGaps, questionKey, type GapRow } from "./chat-gaps";

let nextId = 1;
function row(over: Partial<GapRow>): GapRow {
  const question = over.question ?? "Do I need to pay for shipping?";
  return {
    id: nextId++,
    at: new Date("2026-12-01T15:00:00Z"),
    question,
    questionKey: questionKey(question),
    answer: "I don't know.",
    kind: "no_answer",
    featureRequest: null,
    nearest: [],
    requestId: null,
    dismissedBy: null,
    closedAt: null,
    ...over,
  };
}

describe("knowledge gaps", () => {
  it("groups the same question whatever its case and punctuation", () => {
    expect(questionKey("Do I need to pay for shipping ?")).toBe(questionKey("do i need to pay for SHIPPING"));
    expect(questionKey("  What's   the payout?! ")).toBe("what s the payout");
  });

  it("counts repeats, keeps the newest wording and lists other wordings", () => {
    const groups = groupGaps([
      row({ question: "do i need to pay for shipping", at: new Date("2026-11-30T10:00:00Z") }),
      row({ question: "Do I need to pay for shipping ?", at: new Date("2026-12-01T10:00:00Z") }),
      row({ question: "Can I pay by cheque?", at: new Date("2026-12-01T09:00:00Z") }),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ question: "Do I need to pay for shipping ?", count: 2, status: "open" });
    expect(groups[0].variants).toEqual(["do i need to pay for shipping"]);
    expect(groups[0].firstAt.toISOString()).toBe("2026-11-30T10:00:00.000Z");
  });

  it("puts open gaps first, most asked first, and keeps sent and dismissed apart", () => {
    const closed = new Date("2026-12-01T16:00:00Z");
    const groups = groupGaps([
      row({ question: "Is shipping free?", requestId: "11111111-1111-4111-8111-111111111111", closedAt: closed }),
      row({ question: "Is shipping free?" }),
      row({ question: "hello", dismissedBy: "Sam Rivera", closedAt: closed }),
      row({ question: "Can I pay by cheque?" }),
      row({ question: "Can I pay by cheque?" }),
    ]);
    expect(groups.map((g) => [g.status, g.question, g.count])).toEqual([
      ["open", "Can I pay by cheque?", 2],
      ["open", "Is shipping free?", 1],
      ["sent", "Is shipping free?", 1],
      ["dismissed", "hello", 1],
    ]);
  });

  it("marks a group as a feature wish when any ask was one", () => {
    const [g] = groupGaps([row({}), row({ kind: "feature", featureRequest: "Offer prepaid shipping labels." })]);
    expect(g.kind).toBe("feature");
    expect(gapRequestText(g)).toContain("Offer prepaid shipping labels.");
  });

  it("writes a request that asks for the missing kb/ document", () => {
    const [g] = groupGaps([row({ nearest: [{ id: "faq#quotes", title: "Trading in your phone", heading: "Quotes" }] }), row({})]);
    const text = gapRequestText(g);
    expect(text).toContain("asked 2 times");
    expect(text).toContain('"Do I need to pay for shipping?"');
    expect(text).toContain("Add or update the kb/ document");
    expect(text).toContain("Trading in your phone › Quotes");
    expect(text.length).toBeLessThan(4_000);
  });
});
