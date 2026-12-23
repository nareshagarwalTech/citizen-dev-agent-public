import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CHANGE_GUIDE } from "./change-guide";

const SRC = join(__dirname, "..");
const ROOT = join(SRC, "..", "..", "..");

describe("change guide", () => {
  it("points only at console and runner files that exist", () => {
    const missing: string[] = [];
    for (const g of Object.values(CHANGE_GUIDE)) {
      for (const [, where] of g.change) {
        for (const path of where.match(/\b(?:lib|server|app|components)\/[\w[\]/.-]+\.tsx?\b/g) ?? []) if (!existsSync(join(SRC, path))) missing.push(path);
        for (const path of where.match(/\bpackages\/runner\/src\/[\w/.-]+\.ts\b/g) ?? []) if (!existsSync(join(ROOT, path))) missing.push(path);
      }
    }
    expect(missing).toEqual([]);
  });
});
