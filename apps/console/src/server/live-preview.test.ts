import { afterEach, describe, expect, it, vi } from "vitest";
import { createPgliteDb } from "@/db/client";
import { requests } from "@/db/schema";

const build = { state: "building" as const, url: "https://abc-git-x.vercel.app", version: "Q1", logUrl: null };
vi.mock("./github", async (original) => ({ ...(await original<object>()), previewBuild: async () => build, prPaths: async () => ["src/app/listings/page.tsx"] }));

const ME = "https://citizen-dev-agent.vercel.app";

describe("the running preview of a story", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("offers nothing to open while the first version builds, then the version before once there is one", async () => {
    const { previewStatus } = await import("./live-preview");
    const db = await createPgliteDb("memory://");
    const [r] = await db.insert(requests).values({ requester: "Priya Shah", text: "Count the lots", status: "qa", prBranch: "agent/GH-1-x", prUrl: "https://github.com/o/r/pull/1" }).returning();

    vi.stubGlobal("fetch", async () => new Response("DEPLOYMENT_NOT_FOUND", { status: 404 }));
    expect(await previewStatus(db, r.id, ME)).toMatchObject({ build: { state: "building", url: null }, frame: false });

    vi.stubGlobal("fetch", async () => new Response("ok", { headers: { "content-security-policy": `frame-ancestors ${ME}` } }));
    expect(await previewStatus(db, r.id, ME)).toMatchObject({ build: { url: build.url }, frame: true, pages: ["/listings"] });
  }, 20_000);
});
