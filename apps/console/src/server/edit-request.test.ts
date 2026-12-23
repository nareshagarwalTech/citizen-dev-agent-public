import { describe, expect, it } from "vitest";
import { editableText } from "./requests";

describe("editing a request", () => {
  it("hides the staff portal note so the requester edits only their words", () => {
    expect(editableText("Show stock by grade.\n\n(Asked from the staff portal screen /admin/lots.)")).toBe("Show stock by grade.");
  });
  it("leaves text without the note alone", () => {
    expect(editableText("CSV export please")).toBe("CSV export please");
    expect(editableText("See (Asked from the staff portal screen /admin/lots.) in the middle, then more")).toContain("then more");
  });
});
