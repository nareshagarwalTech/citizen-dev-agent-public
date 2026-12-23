import { describe, expect, it } from "vitest";
import type { RequestRow } from "@/db/schema";
import { createSessionValue, readSessionValue } from "@/lib/session";
import { adfToText, toAdf } from "./jira";
import { splitCriteria } from "./tracker-sync";
import { referencedNumbers, sectionsToMarkdown } from "./tracker";
import { storyWorkItem } from "./runs";

const SECRET = "test-secret-test-secret-test-secret-00";

describe("console session", () => {
  it("round-trips a signed session", async () => {
    const value = await createSessionValue(SECRET, "Naresh (PO)");
    expect(await readSessionValue(SECRET, value)).toEqual({ name: "Naresh (PO)" });
  });

  it("rejects a tampered or foreign cookie", async () => {
    const value = await createSessionValue(SECRET, "Tester");
    expect(await readSessionValue(SECRET, value.replace("Tester", "Admin"))).toBeNull();
    expect(await readSessionValue("another-secret-another-secret-0000", value)).toBeNull();
    expect(await readSessionValue(SECRET, "garbage")).toBeNull();
  });
});

describe("Jira text", () => {
  it("round-trips headings and bullets through Atlassian Document Format", () => {
    const adf = toAdf([{ paragraphs: ["As a buyer I want CSV."] }, { heading: "Acceptance criteria", bullets: ["AC1: file downloads", "AC2: filters apply"] }]);
    const text = adfToText(adf);
    expect(text).toContain("## Acceptance criteria");
    expect(text).toContain("- AC1: file downloads");
  });

  it("pulls acceptance criteria out of a Jira description", () => {
    const { acceptanceCriteria, description } = splitCriteria(
      "As a buyer I want CSV.\n\n## Acceptance criteria\n- AC1: file downloads\n- filters apply\n\n## Notes\nKeep it simple.",
    );
    expect(acceptanceCriteria).toEqual(["file downloads", "filters apply"]);
    expect(description).toContain("As a buyer I want CSV.");
    expect(description).toContain("Keep it simple.");
    expect(description).not.toContain("file downloads");
  });
});

describe("story → work item", () => {
  const row = {
    storyKey: "ABC-7",
    planApprovedBy: null,
    story: {
      title: "Show last-changed dates",
      userStory: "As pricing staff I want dates.",
      background: "Context.",
      acceptanceCriteria: ["Given x, when y, then z."],
      outOfScope: ["Audit history"],
      impactedModules: ["admin"],
      kbReferences: ["features.admin-pricing"],
      kbUpdatesNeeded: ["kb/features/admin-pricing.md"],
      riskTier: "low",
      riskReason: "Read-only",
      testNotes: "Fix the clock.",
    },
  } as unknown as RequestRow;

  it("carries criteria, risk and KB references to the build agent", () => {
    const item = storyWorkItem(row);
    expect(item).toMatchObject({ key: "ABC-7", type: "story", riskTier: "low", kbRefs: ["features.admin-pricing"] });
    expect(item.acceptanceCriteria).toEqual(["Given x, when y, then z."]);
    expect(item.description).toContain("Out of scope:\n- Audit history");
  });

  it("hands the product owner's approval note to the build agent", () => {
    const withNote = { ...row, answers: [{ question: "Product owner's note on approving the story", answer: "Outline 2px var(--brand)." }] } as RequestRow;
    expect(storyWorkItem(withNote).description).toContain("The product owner approved the story with this note, which settles the points it covers: Outline 2px var(--brand).");
    expect(storyWorkItem(row).description).not.toContain("product owner approved");
  });

  it("refuses a request without an approved story key", () => {
    expect(() => storyWorkItem({ ...row, storyKey: null })).toThrow();
  });
});

describe("GitHub Issues tracker", () => {
  it("renders story sections as Markdown", () => {
    expect(sectionsToMarkdown([{ paragraphs: ["As a buyer I want CSV."] }, { heading: "Acceptance criteria", bullets: ["AC1: downloads"] }])).toBe(
      "As a buyer I want CSV.\n\n### Acceptance criteria\n\n- AC1: downloads",
    );
  });

  it("finds the story and PR a bug refers to", () => {
    expect(referencedNumbers("Story: #12 · found on pull request #8. Not a ref: abc#3")).toEqual([12, 8]);
  });

  it("reads acceptance criteria from a Markdown issue", () => {
    const { acceptanceCriteria } = splitCriteria("Intro\n\n### Acceptance criteria\n\n- AC1: a\n- AC2: b\n\n### Out of scope\n\n- c");
    expect(acceptanceCriteria).toEqual(["a", "b"]);
  });
});

import { parseRunMeta } from "./github";

describe("run cost from the PR", () => {
  it("reads turns and cost from the build agent's PR footer", () => {
    expect(parseRunMeta("- Model: `claude-sonnet-5-5` · turns: 44 · attempts: 1 · cost: $0.47")).toEqual({ turns: 44, costUsd: 0.47 });
    expect(parseRunMeta("no footer here")).toBeNull();
  });
});
