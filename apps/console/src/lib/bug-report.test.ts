import { describe, expect, it } from "vitest";
import { newRequestInput } from "@/server/requests";
import { bugRequestText } from "./bug-report";

describe("bug report text", () => {
  it("puts what went wrong first, then what was expected and where", () => {
    expect(bugRequestText({ what: " The date is a day late. ", expected: "Today's date", where: "Tracking page" })).toBe(
      "Fix a bug: The date is a day late.\n\nWhat should happen instead: Today's date\n\nWhere it happens: Tracking page",
    );
  });
  it("leaves out what the person didn't fill in", () => {
    expect(bugRequestText({ what: "Download fails", expected: " ", where: "" })).toBe("Fix a bug: Download fails");
  });
  it("fits the request limit when every field is full", () => {
    const text = bugRequestText({ what: "x".repeat(2500), expected: "y".repeat(800), where: "z".repeat(200) });
    expect(newRequestInput.safeParse({ text }).success).toBe(true);
  });
});
