import { describe, expect, it } from "vitest";
import { parseVercelComment } from "./github";

const row = (status: string, link: string) =>
  `| Project | Deployment | Actions | Updated |\n| :--- | :----- | :------ | :------ |\n| [abc](https://vercel.com/team/abc) | ![${status}](https://vercel.com/static/status/${status.toLowerCase()}.svg) ${link} |  | <relative-time datetime="2026-12-03T23:12:08Z">Dec 3</relative-time> |`;

describe("Vercel bot comment", () => {
  it("reads a ready preview", () => {
    expect(parseVercelComment(row("Ready", "[Preview](https://abc-git-x.vercel.app)"))).toEqual({ url: "https://abc-git-x.vercel.app", state: "ready" });
  });

  it("points a failed build at its Vercel log", () => {
    expect(parseVercelComment(row("Error", "[Error](https://vercel.com/team/abc/HpKu)"))).toEqual({ url: "https://vercel.com/team/abc/HpKu", state: "error" });
  });

  it("knows nothing while it is still building", () => {
    expect(parseVercelComment(row("Building", "[Inspect](https://vercel.com/team/abc/Q1)"))).toBeNull();
  });
});
