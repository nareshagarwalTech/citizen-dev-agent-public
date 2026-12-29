import { describe, expect, it } from "vitest";
import { allowsFraming, canPreview, changedPages, parsePreviewBuild, safePreviewUrl } from "./live-preview";

const APP = "https://abc-marketplace-git-agent-gh-40-799072-team.vercel.app";
// The Vercel bot's comment, as it writes it on abc-marketplace pull requests.
const comment = (status: string, id: string, preview = "") =>
  `[vc]: #abc=:eyJ9\nThe latest updates on your projects. Learn more about [Vercel for GitHub](https://vercel.link/github-learn-more).\n\n| Project | Deployment | Actions | Updated |\n| :--- | :----- | :------ | :------ |\n| <a href="https://vercel.com/team/abc"><img src="https://vercel.com/api/www/avatar?projectId=prj_1" /></a> [abc](https://vercel.com/team/abc) | ![${status}](https://vercel.com/static/status/${status.toLowerCase()}.svg) [${status}](https://vercel.com/team/abc/${id}) | ${preview} | <relative-time datetime="2026-12-04T20:06:44.312Z">Dec 4</relative-time> |`;

describe("the preview build", () => {
  it("is ready with its address and a version that changes per deployment", () => {
    const one = parsePreviewBuild(comment("Ready", "Cow4", `[Preview](${APP})`));
    expect(one).toEqual({ state: "ready", url: APP, version: "Cow4", logUrl: "https://vercel.com/team/abc/Cow4" });
    expect(parsePreviewBuild(comment("Ready", "Dog5", `[Preview](${APP})`))?.version).toBe("Dog5");
  });

  it("is building before there is an address, and keeps the last version's address while the next one builds", () => {
    expect(parsePreviewBuild(comment("Building", "Q1"))).toMatchObject({ state: "building", url: null });
    expect(parsePreviewBuild(comment("Building", "Q1", `[Preview](${APP})`))).toMatchObject({ state: "building", url: APP });
  });

  it("points a failed build at its log", () => {
    expect(parsePreviewBuild(comment("Error", "HpKu"))).toEqual({ state: "failed", url: null, version: "HpKu", logUrl: "https://vercel.com/team/abc/HpKu" });
  });

  it("knows nothing from a comment that isn't a deployment table", () => {
    expect(parsePreviewBuild("Deployment has completed")).toBeNull();
  });
});

describe("preview addresses", () => {
  it("accepts only plain https Vercel addresses", () => {
    expect(safePreviewUrl(`${APP}/listings?x=1`)).toBe(APP);
    for (const bad of ["http://a.vercel.app", "https://vercel.app.evil.com", "https://evil.com/.vercel.app", "https://u:p@a.vercel.app", "https://a.vercel.app:8443", "javascript:alert(1)", "", null]) {
      expect(safePreviewUrl(bad), String(bad)).toBeNull();
    }
  });
});

describe("framing", () => {
  const me = "https://citizen-dev-agent.vercel.app";
  it("follows the app's headers", () => {
    expect(allowsFraming(new Headers(), me)).toBe(true);
    expect(allowsFraming(new Headers({ "x-frame-options": "DENY" }), me)).toBe(false);
    expect(allowsFraming(new Headers({ "content-security-policy": `default-src 'self'; frame-ancestors 'self' ${me}` }), me)).toBe(true);
    expect(allowsFraming(new Headers({ "content-security-policy": "frame-ancestors 'none'" }), me)).toBe(false);
  });
});

describe("changed screens", () => {
  it("turns changed files into screens, most specific first", () => {
    expect(
      changedPages(["src/app/feedback-widget.tsx", "src/app/listings/page.tsx", "src/app/listings/filters.tsx", "src/app/admin/(portal)/pricing/page.tsx", "src/app/listings/filters.test.tsx"]),
    ).toEqual(["/admin/pricing", "/listings", "/"]);
  });

  it("leaves out what can't be opened directly", () => {
    expect(changedPages(["src/app/quote/[id]/page.tsx", "src/app/api/health/route.ts", "src/app/layout.tsx", "src/app/_parts/x.tsx", "kb/a.md"])).toEqual([]);
  });
});

describe("when a story can be previewed", () => {
  const r = { prBranch: "agent/GH-1-x", mergedAt: null, deletedAt: null };
  it("is from the build until the merge", () => {
    expect(canPreview({ ...r, status: "building", prBranch: null })).toBe(true);
    expect(canPreview({ ...r, status: "qa" })).toBe(true);
    expect(canPreview({ ...r, status: "escalated", prBranch: null })).toBe(false);
    expect(canPreview({ ...r, status: "story_review" })).toBe(false);
    expect(canPreview({ ...r, status: "done", mergedAt: new Date() })).toBe(false);
    expect(canPreview({ ...r, status: "qa", deletedAt: new Date() })).toBe(false);
  });
});
