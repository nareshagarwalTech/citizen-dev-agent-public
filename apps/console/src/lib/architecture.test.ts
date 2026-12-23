import { describe, expect, it } from "vitest";
import { AGENTS } from "./agents";
import { AGENT_ARCH, STEPS } from "./architecture";
import { navFor } from "@/components/nav-links";

describe("architecture reference", () => {
  it("covers every agent on the Agents page", () => {
    const covered = new Set(AGENT_ARCH.map((a) => a.id));
    expect(AGENTS.map((a) => a.id).filter((id) => !covered.has(id))).toEqual([]);
  });

  it("gives every step and agent a production answer and an improvement", () => {
    for (const s of STEPS) expect([s.id, s.production.length > 0 && s.improve.length > 0 && s.code.length > 0]).toEqual([s.id, true]);
    for (const a of AGENT_ARCH) expect([a.id, a.production.length > 0 && a.improve.length > 0]).toEqual([a.id, true]);
  });

  it("uses unique anchors", () => {
    const ids = [...STEPS.map((s) => s.id), ...AGENT_ARCH.map((a) => `agent-${a.id}`)];
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("shows Architecture in the menu to the admin only, and the admin every page", () => {
    const links = (role: Parameters<typeof navFor>[0]) => navFor(role).flatMap((g) => g.items.map((i) => i.href));
    expect(links("admin")).toContain("/architecture");
    expect(links("admin")).toContain("/security");
    for (const role of ["requester", "product_owner", "tech_lead", "qa", "developer"] as const) expect(links(role)).not.toContain("/architecture");
  });
});
