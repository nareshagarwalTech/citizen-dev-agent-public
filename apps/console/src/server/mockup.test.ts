import { describe, expect, it } from "vitest";
import { sanitizeMockupHtml, screenFor } from "./mockup";

describe("mockup sanitiser", () => {
  const evil = `<html><head><title>x</title><script>alert(1)</script><link rel="stylesheet" href="https://evil.example/a.css"></head>
<body onload="steal()"><img src="https://evil.example/t.png"><a href="javascript:alert(1)">x</a>
<div style="background:url(https://evil.example/b.png)">ok</div><iframe src="https://evil.example"></iframe>
<style>@import url("https://evil.example/c.css"); .a{color:red}</style><p class="new">New thing</p></body></html>`;
  const out = sanitizeMockupHtml(evil);

  it("removes scripts, handlers, frames, external links and imports", () => {
    expect(out).not.toMatch(/<script/i);
    expect(out).not.toMatch(/onload=/i);
    expect(out).not.toMatch(/evil\.example/);
    expect(out).not.toMatch(/javascript:/i);
    expect(out).not.toMatch(/<iframe/i);
    expect(out).not.toMatch(/@import/i);
  });

  it("keeps the content and adds a strict CSP and the highlight style", () => {
    expect(out).toContain("New thing");
    expect(out).toContain(".a{color:red}");
    expect(out).toContain("Content-Security-Policy");
    expect(out).toContain("default-src 'none'");
    expect(out).toContain(".new{outline");
  });

  it("wraps a fragment in a document", () => {
    expect(sanitizeMockupHtml("<p>hi</p>")).toMatch(/^<!doctype html><html><head><meta http-equiv="Content-Security-Policy"/);
  });
});

describe("which screen to mock", () => {
  it("prefers the staff portal screen the request came from", () => {
    expect(screenFor("Show who changed prices.\n\n(Asked from the staff portal screen /admin/pricing.)", ["quotes"])).toBe("/admin/pricing");
  });
  it("reads what the request is about before the modules", () => {
    // The bug: modules ["admin", "quotes"] picked the pricing screen for a staff quotes change.
    expect(screenFor("On the staff quotes list, show how many days are left before each quote expires.", ["admin", "quotes"])).toBe("/admin/quotes");
    expect(screenFor("Customers keep asking us to email them their trade-in quote so they don't lose it.", ["quotes"])).toBe("/quote");
    expect(screenFor("Pricing wants to see who changed a base price and when.", ["pricing", "admin"])).toBe("/admin/pricing");
    expect(screenFor("Wholesale buyers want to download the lots they're looking at as a spreadsheet.", ["wholesale"])).toBe("/listings");
    expect(screenFor("Ops staff should see which trade-ins were regraded after inspection.", ["grading"])).toBe("/admin/trade-ins");
    expect(screenFor("Let customers track their payout status.", ["payouts"])).toBe("/track");
  });
  it("uses a screen path named in the request or story", () => {
    expect(screenFor("Add a filter", ["admin"], "Filter lots on /admin/lots")).toBe("/admin/lots");
  });
  it("falls back to the story's modules", () => {
    expect(screenFor("CSV export please", ["wholesale"])).toBe("/listings");
    expect(screenFor("something", ["unknown"])).toBe("/");
  });
});
