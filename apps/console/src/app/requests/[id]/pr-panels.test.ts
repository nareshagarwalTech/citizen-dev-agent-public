import { describe, expect, it } from "vitest";
import { fileKind } from "./pr-panels";

describe("fileKind", () => {
  it("groups a pull request's files by what they are", () => {
    expect(fileKind("src/app/layout.tsx")).toBe("code");
    expect(fileKind("src/domain/csv.test.ts")).toBe("tests");
    expect(fileKind("e2e/help-link.spec.ts")).toBe("tests");
    expect(fileKind("kb/features/help-link.md")).toBe("docs");
    expect(fileKind("README.md")).toBe("docs");
    expect(fileKind("playwright.config.ts")).toBe("other");
    expect(fileKind("package-lock.json")).toBe("generated");
  });
});
