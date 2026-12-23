import { describe, expect, it } from "vitest";
import { HELP, SCORE_HOW, helpText, kpiHelp, reviewerHelp, scoreHelp } from "./metric-help";
import { SIZE_BAD, SIZE_WARN } from "./scorecards";
import { STAGE_TARGET_HOURS } from "./stage-metrics";

describe("metric help", () => {
  it("puts the request's own reason into the one-line help", () => {
    const t = helpText(HELP.clarity, "It doesn't say which page.");
    expect(t).toContain("Clarity:");
    expect(t).toContain("Vague — the main ask is unclear");
    expect(t).toContain("For this request: It doesn't say which page.");
  });

  it("adds the stage target to time tiles and the stage's own pass label", () => {
    const stage = Object.keys(STAGE_TARGET_HOURS)[0];
    expect(kpiHelp("waiting", stage).how).toContain("Target here:");
    expect(kpiHelp("usually", stage).how).not.toContain("Target here:");
    expect(kpiHelp("passRate", "code_review").title).not.toBe("");
  });

  it("explains every reviewer score with the rubric", () => {
    const h = reviewerHelp("testable");
    expect(h.what.length).toBeGreaterThan(5);
    expect(h.scale?.map(([l]) => l)).toEqual(["5", "4", "3", "1–2"]);
  });

  it("states the size thresholds the rule applies", () => {
    expect(SCORE_HOW["code_review:size"]).toContain(String(SIZE_WARN));
    expect(SCORE_HOW["code_review:size"]).toContain(String(SIZE_BAD));
    expect(scoreHelp("code_review", "nope", "x")).toBeNull();
    expect(scoreHelp("tech_review", "security", "Security / auth")?.how).toContain("Decide");
  });
});
