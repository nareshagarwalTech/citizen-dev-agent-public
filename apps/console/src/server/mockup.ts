import { z } from "zod";

/** What the mockup agent returns. The HTML is untrusted model output: it is sanitised and shown in a sandbox. */
export const mockupOutputSchema = z.object({
  screenTitle: z.string().describe("Which screen this shows, e.g. 'Staff portal › Pricing'"),
  html: z
    .string()
    .describe(
      "A complete, self-contained HTML document: one <style> block with all CSS, no <script>, no external URLs, no images except inline SVG. Mark everything new or changed with class=\"new\".",
    ),
  notes: z.array(z.string()).describe("2-4 short notes on what changed on the screen, in plain words for the requester."),
});
export type MockupOutput = z.infer<typeof mockupOutputSchema>;

export type Mockup = MockupOutput & { model: string; costUsd: number; sourceFiles: string[]; at: string; revision: number };

const MAX_HTML = 120_000;

/**
 * Defence in depth for model-generated HTML: strip anything that can run code or reach the network, then add a CSP.
 * The page also renders it in <iframe sandbox> (no scripts, no forms, no same-origin), so this is a second layer.
 */
export function sanitizeMockupHtml(html: string): string {
  let out = html.slice(0, MAX_HTML);
  out = out
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<script\b[^>]*>/gi, "")
    .replace(/<(iframe|object|embed|link|base|frame|frameset|applet|portal)\b[^>]*>/gi, "")
    .replace(/<\/(iframe|object|embed|frame|frameset|applet|portal)\s*>/gi, "")
    .replace(/<meta\b[^>]*http-equiv[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(href|src|action|formaction|xlink:href|poster|background)\s*=\s*("|')\s*(javascript:|https?:|\/\/|data:text\/html)[^"']*\2/gi, "")
    .replace(/url\(\s*(['"]?)\s*(https?:|\/\/)[^)]*\)/gi, "none")
    .replace(/@import[^;]+;/gi, "");
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">`;
  const banner = `<style>.new{outline:2px dashed #d97706;outline-offset:2px;position:relative}.new::after{content:"New";position:absolute;top:-10px;right:-6px;background:#d97706;color:#fff;font:600 10px/1.4 system-ui;padding:0 4px;border-radius:4px}</style>`;
  return /<head[^>]*>/i.test(out) ? out.replace(/<head([^>]*)>/i, `<head$1>${csp}${banner}`) : `<!doctype html><html><head>${csp}${banner}</head><body>${out}</body></html>`;
}

/** Story modules → the app screens (source files) a mockup of that change should start from. First existing file wins. */
export const SCREEN_SOURCES: Record<string, string[]> = {
  "/admin/pricing": ["src/app/admin/(portal)/pricing/page.tsx", "src/app/admin/(portal)/pricing/pricing-forms.tsx", "src/app/admin/pricing/page.tsx", "src/app/admin/pricing/pricing-forms.tsx"],
  "/admin/quotes": ["src/app/admin/(portal)/quotes/page.tsx"],
  "/admin/trade-ins": ["src/app/admin/(portal)/trade-ins/page.tsx"],
  "/admin/lots": ["src/app/admin/(portal)/lots/page.tsx"],
  "/admin": ["src/app/admin/(portal)/page.tsx"],
  "/listings": ["src/app/listings/page.tsx"],
  "/quote": ["src/app/quote/[id]/page.tsx", "src/app/quote/quote-form.tsx"],
  "/track": ["src/app/track/track-form.tsx"],
};

const MODULE_SCREENS: Record<string, string> = {
  pricing: "/admin/pricing",
  admin: "/admin",
  quotes: "/quote",
  grading: "/admin/trade-ins",
  payouts: "/track",
  wholesale: "/listings",
};

/** What each screen is about, in the words people use. `staff` screens are the staff portal; the rest face customers. */
const SCREEN_WORDS: Array<{ screen: string; staff: boolean; words: RegExp }> = [
  { screen: "/admin/quotes", staff: true, words: /\bquotes?\b|\bexpir/g },
  { screen: "/admin/trade-ins", staff: true, words: /\btrade-?ins?\b|\binspect|\bgrad(e|ing)\b|\bregrade|\breceived\b|\bdevices? (we|that) (got|received)/g },
  { screen: "/admin/lots", staff: true, words: /\blots?\b|\benquir(y|ies)\b|\bwholesale\b|\bbuyers?\b/g },
  { screen: "/admin/pricing", staff: true, words: /\bpric(e|es|ing)\b|\bmultipliers?\b|\bbase price/g },
  { screen: "/admin", staff: true, words: /\bdashboard\b|\boverview\b|\bhome\b|\bstaff portal\b/g },
  { screen: "/listings", staff: false, words: /\blistings?\b|\blots?\b|\bwholesale\b|\bbuyers?\b|\bspreadsheet|\bcsv\b/g },
  { screen: "/quote", staff: false, words: /\bquotes?\b|\btrade-?in\b|\bgrade\b|\bcondition\b/g },
  { screen: "/track", staff: false, words: /\btrack(ing)?\b|\bpayouts?\b|\bshipp(ing|ed)\b|\bstatus\b/g },
];

const STAFF = /\b(staff|admin|portal|ops|operations|team|internal|back[- ]office|employees?)\b/;
const CUSTOMER = /\b(customers?|consumers?|sellers?|public|website|buyers? (see|can))\b/;

/**
 * Which screen to mock. The staff portal screen the request came from wins. Otherwise each screen is scored by how
 * often the request and story mention it (a path like /admin/lots counts most), staff screens favoured when the text
 * is about staff and customer screens when it is about customers; the story's modules only break ties or fill in.
 */
export function screenFor(requestText: string, modules: string[], storyText = ""): string {
  const fromPortal = requestText.match(/\(Asked from the staff portal screen (\/admin[a-z0-9/-]*)\.\)/)?.[1];
  if (fromPortal && SCREEN_SOURCES[fromPortal]) return fromPortal;

  const text = `${requestText}\n${storyText}`.toLowerCase();
  const named = [...text.matchAll(/(\/admin(?:\/[a-z-]+)?|\/listings|\/quote|\/track)\b/g)].map((m) => m[1]).find((p) => SCREEN_SOURCES[p]);
  if (named) return named;

  const staff = STAFF.test(text) || modules.includes("admin");
  const customer = CUSTOMER.test(text);
  const moduleScreens = modules.map((m) => MODULE_SCREENS[m]).filter(Boolean);
  let best = { screen: "", score: 0 };
  for (const s of SCREEN_WORDS) {
    const hits = text.match(s.words)?.length ?? 0;
    if (!hits) continue;
    const audience = s.staff ? (staff ? 2 : customer ? -2 : 0) : customer ? 2 : staff ? -2 : 0;
    const score = hits * 2 + audience + (moduleScreens.includes(s.screen) ? 1 : 0);
    if (score > best.score) best = { screen: s.screen, score };
  }
  if (best.screen) return best.screen;
  return moduleScreens[0] ?? "/";
}
