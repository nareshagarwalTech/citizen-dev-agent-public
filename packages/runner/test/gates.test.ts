import { describe, expect, it } from "vitest";
import { allowedMigrationMeta } from "../src/gates.js";

const journal = (...tags: string[]) => JSON.stringify({ version: "7", dialect: "postgresql", entries: tags.map((tag, idx) => ({ idx, tag, when: idx })) });

describe("generated drizzle meta", () => {
  it("allows the journal and new snapshot that come with a new migration", () => {
    const allowed = allowedMigrationMeta({
      added: ["drizzle/0003_quote_promo_code.sql", "drizzle/meta/0003_snapshot.json"],
      baseJournal: journal("0000_a", "0001_b", "0002_c"),
      newJournal: journal("0000_a", "0001_b", "0002_c", "0003_quote_promo_code"),
    });
    expect([...allowed].sort()).toEqual(["drizzle/meta/0003_snapshot.json", "drizzle/meta/_journal.json"]);
  });

  it("allows nothing without a new migration file", () => {
    expect(allowedMigrationMeta({ added: ["drizzle/meta/0003_snapshot.json"], baseJournal: journal("0000_a"), newJournal: journal("0000_a", "0003_x") }).size).toBe(0);
  });

  it("keeps the journal protected when history is rewritten or an entry has no migration", () => {
    const added = ["drizzle/0003_x.sql", "drizzle/meta/0003_snapshot.json"];
    expect(allowedMigrationMeta({ added, baseJournal: journal("0000_a", "0001_b"), newJournal: journal("0000_a", "0003_x") }).has("drizzle/meta/_journal.json")).toBe(false);
    expect(allowedMigrationMeta({ added, baseJournal: journal("0000_a"), newJournal: journal("0000_a", "0003_x", "0004_y") }).has("drizzle/meta/_journal.json")).toBe(false);
  });

  it("does not allow a changed (not added) older snapshot", () => {
    const allowed = allowedMigrationMeta({ added: ["drizzle/0003_x.sql"], baseJournal: journal("0000_a"), newJournal: journal("0000_a", "0003_x") });
    expect(allowed.has("drizzle/meta/0002_snapshot.json")).toBe(false);
    expect(allowed.has("drizzle/meta/_journal.json")).toBe(true);
  });
});
