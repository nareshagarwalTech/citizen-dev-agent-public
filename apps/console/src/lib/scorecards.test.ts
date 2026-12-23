import { describe, expect, it } from "vitest";
import type { StoredPlan } from "@/server/plan-schema";
import { codeReviewScorecard, techScorecard, toneCounts } from "./scorecards";

const flag = (changed: boolean) => ({ changed, detail: changed ? "changes" : "no change" });
const plan: StoredPlan = {
  approach: "Add a column.",
  changes: [
    { path: "src/app/quote/page.tsx", change: "show it" },
    { path: "src/db/schema.ts", change: "column" },
  ],
  tests: ["unit", "e2e"],
  risks: [],
  outOfScope: [],
  size: "medium",
  impact: {
    areas: [{ area: "frontend", what: "quote page" }],
    infrastructure: flag(false),
    security: flag(true),
    data: flag(true),
    dependencies: [],
    complexity: "low",
    complexityReason: "Small.",
    effort: "1 run",
    rollback: "Revert.",
    reviewChecklist: [],
  },
};
const tone = (items: ReturnType<typeof techScorecard>, key: string) => items.find((i) => i.key === key)?.tone;

describe("tech scorecard", () => {
  it("flags security red, data amber, and medium size amber", () => {
    const s = techScorecard(plan, 2);
    expect(tone(s, "security")).toBe("bad");
    expect(tone(s, "data")).toBe("warn");
    expect(tone(s, "infra")).toBe("ok");
    expect(tone(s, "code")).toBe("warn");
  });

  it("says when an older plan never assessed personal data, API or rollback", () => {
    const s = techScorecard(plan, 2);
    expect(tone(s, "personal_data")).toBe("unknown");
    expect(tone(s, "api")).toBe("unknown");
    expect(tone(s, "rollback")).toBe("unknown");
  });

  it("warns when there are fewer planned tests than criteria", () => {
    expect(tone(techScorecard(plan, 3), "tests")).toBe("warn");
    expect(tone(techScorecard(plan, 2), "tests")).toBe("ok");
  });

  it("is empty with no plan", () => {
    expect(techScorecard(null, 2)).toEqual([]);
  });
});

describe("code review scorecard", () => {
  const base = {
    plan,
    criteriaCount: 2,
    gates: [
      { name: "No protected paths", passed: true, detail: "" },
      { name: "npm run verify", passed: true, detail: "" },
    ],
    runs: [{ costUsd: 1.2, turns: 30 }],
    budgetUsd: 5,
    bugs: 0,
    preview: { url: "https://preview.example", state: "ready" },
  };
  const facts = {
    additions: 120,
    deletions: 10,
    changedFiles: 4,
    files: [
      { path: "src/app/quote/page.tsx", additions: 60, deletions: 5 },
      { path: "src/db/schema.ts", additions: 5, deletions: 0 },
      { path: "src/app/quote/page.test.tsx", additions: 50, deletions: 0 },
      { path: "src/lib/extra.ts", additions: 5, deletions: 5 },
    ],
    checks: [
      { name: "verify", status: "completed", conclusion: "success", url: null },
      { name: "e2e", status: "completed", conclusion: "failure", url: "https://ci/e2e" },
    ],
  };
  const card = codeReviewScorecard({ ...base, facts });
  const get = (key: string) => card.find((i) => i.key === key)!;

  it("fails CI when any check failed, and links the failure", () => {
    expect(get("ci")).toMatchObject({ tone: "bad", value: "1 of 2 failed", link: "https://ci/e2e" });
  });

  it("finds test files, size and files outside the plan", () => {
    expect(get("tests").tone).toBe("ok");
    expect(get("size")).toMatchObject({ tone: "ok", value: "80 lines of code, 50 of tests, 0 of docs (4 files)" });
    expect(get("scope")).toMatchObject({ tone: "warn", items: ["src/lib/extra.ts"] });
  });

  it("marks schema files as sensitive", () => {
    expect(get("sensitive").items).toEqual(["src/db/schema.ts (database)"]);
  });

  it("passes guardrails, preview and effort; no bugs", () => {
    expect([get("guardrails").tone, get("preview").tone, get("effort").tone, get("bugs").tone]).toEqual(["ok", "ok", "ok", "ok"]);
  });

  it("goes red with no tests, a large diff, a failed gate or an overspent build", () => {
    const bad = codeReviewScorecard({
      ...base,
      facts: { ...facts, files: [...facts.files.filter((f) => !f.path.includes(".test.")), { path: "src/big.ts", additions: 500, deletions: 0 }] },
      gates: [{ name: "Tests not weakened", passed: false, detail: "removed 2 tests" }],
      runs: [{ costUsd: 6, turns: 80 }],
    });
    const t = (k: string) => bad.find((i) => i.key === k)!.tone;
    expect([t("tests"), t("size"), t("guardrails"), t("effort")]).toEqual(["bad", "bad", "bad", "bad"]);
  });

  it("counts only code a person reads: generated files aside, tests and docs apart", () => {
    const card2 = codeReviewScorecard({
      ...base,
      facts: {
        ...facts,
        files: [
          { path: "src/a.ts", additions: 150, deletions: 0 },
          { path: "drizzle/meta/0003_snapshot.json", additions: 555, deletions: 0 },
          { path: "e2e/a.spec.ts", additions: 300, deletions: 0 },
          { path: "kb/features/a.md", additions: 100, deletions: 0 },
        ],
      },
    });
    const size = card2.find((i) => i.key === "size")!;
    expect(size.tone).toBe("ok");
    expect(size.value).toBe("150 lines of code, 300 of tests, 100 of docs (3 files)");
    expect(size.detail).toMatch(/555 generated lines/);
  });

  it("does not count required KB docs or the plan's own migration as drift", () => {
    const withSchema = plan;
    const card2 = codeReviewScorecard({
      ...base,
      plan: withSchema,
      facts: { ...facts, files: [...facts.files, { path: "kb/domain/x.md", additions: 3, deletions: 0 }, { path: "drizzle/0003_new_thing.sql", additions: 2, deletions: 0 }] },
    });
    expect(card2.find((i) => i.key === "scope")!.items).toEqual(["src/lib/extra.ts"]);
  });

  it("shows a failed preview build as red with its log", () => {
    const card2 = codeReviewScorecard({ ...base, facts, preview: { url: "https://vercel.com/x/y/abc", state: "error" } });
    expect(card2.find((i) => i.key === "preview")).toMatchObject({ tone: "bad", value: "The preview build failed", link: "https://vercel.com/x/y/abc" });
  });

  it("trusts passing CI when the build sent no gate results", () => {
    const green = { ...facts, checks: [{ name: "verify", status: "completed", conclusion: "success", url: null }] };
    const card2 = codeReviewScorecard({ ...base, facts: green, gates: [] });
    expect(card2.find((i) => i.key === "guardrails")).toMatchObject({ tone: "ok" });
    const card3 = codeReviewScorecard({ ...base, facts, gates: [] });
    expect(card3.find((i) => i.key === "guardrails")!.tone).toBe("unknown");
  });

  it("says GitHub can't be read instead of guessing", () => {
    const none = codeReviewScorecard({ ...base, facts: null });
    expect(none[0]).toMatchObject({ key: "github", tone: "unknown" });
    expect(none.some((i) => i.key === "ci")).toBe(false);
  });

  it("counts tones", () => {
    expect(toneCounts(card).bad).toBe(1);
  });
});

describe("tech scorecard for a plan without the impact section", () => {
  it("lists every architect check as not assessed", () => {
    const old: StoredPlan = { ...plan, impact: undefined };
    const s = techScorecard(old, 2);
    expect(s.filter((i) => i.tone === "unknown").map((i) => i.key)).toEqual(["security", "personal_data", "data", "infra", "api", "performance", "rollback"]);
  });
});
