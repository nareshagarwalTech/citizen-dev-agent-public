import type { AskSource } from "@/db/schema";
import { AGENT_ARCH, PLATFORM, STEPS } from "@/lib/architecture";
import { AGENT_HOOD, BUILD_HOOD, EVENT_HOOD, type Hood } from "@/lib/trace-hood";

/**
 * The platform's own technical reference as searchable entries, built from the same data as the Architecture page
 * and the Under the hood pages (lib/architecture.ts, lib/trace-hood.ts), plus measured facts and known gaps. Ask searches
 * it with the platform_architecture tool, so technical questions are answered from what the code says.
 */
export type PlatformDoc = { id: string; title: string; href: string; text: string; /** Reference lines naming file · function, checked against the code index. */ code?: string[] };

/** Characters of each entry the Ask tool returns; every entry must fit so nothing (e.g. run-time config) is cut. */
export const PLATFORM_DOC_MAX = 6_000;

const list = (title: string, items: string[] | undefined) => (items?.length ? `${title}:\n${items.map((i) => `- ${i}`).join("\n")}` : "");

function hoodText(h: Hood): string {
  return [
    h.what,
    list("Code path (file · function)", h.code),
    list("Sent over the wire", h.sent),
    h.returns ? `Returns: ${h.returns}` : "",
    list("Guards", h.guards),
    list("Change at design time (git)", h.designTime),
    list("Change at run time (config)", h.runTime),
    list("In a production system", h.production),
    list("Likely questions", h.asks?.map((a) => `${a.q} ${a.a}`)),
  ]
    .filter(Boolean)
    .join("\n");
}

const FACTS = `Measured on the prototype (synthetic data, ABC Co is fictional):
- GH-37 (Copy button by the quote reference): request to merged and live in production in 33 minutes, 14 human decisions,
  $0.632 of AI in total: 33 console model calls $0.396 and one build $0.236.
- GH-37 build: claude-sonnet-5-5, effort medium (low risk), 23 turns, about 3 minutes of agent work and 85 seconds of
  independent checks, all 8 gates passed, PR #38.
- Prompt cache: 23% of GH-37's console prompt tokens were cache reads.
- High-risk journey GH-17 (pricing confirmation): $0.83, tech-lead plan approval with a written note.
- Whole prototype over 4 days, every failed run included: about $10.
- Tests: console 193, runner 34, client hook policy 44. Models: Sonnet writes (story, mockup, plan, build); Haiku
  reviews and chats (critic, stage advice, Ask, feedback triage).`;

const GAPS = `Known gaps (not built, or weaker than it sounds), and the fix:
- Evals run only on demand (Evals page Run button or npm run eval in apps/console), not in CI or on a schedule. Fix:
  run them on every prompt or model change in CI with a pass threshold.
- One repository per console (GITHUB_REPO in apps/console/src/lib/env.ts). No tenant_id or row-level security in
  apps/console/src/db/schema.ts. Fix: repo and tenant columns on requests and runs, Postgres RLS.
- Builds in GitHub Actions post only a summary to the console; the tool-by-tool events stay in the run's events.jsonl
  unless the CDA_CONSOLE_URL variable and CDA_CONSOLE_TOKEN secret are set on the client repo.
- No feature flags in the client app. Fix: OpenFeature with LaunchDarkly or Unleash.
- The approved plan reaches the build only through the tech lead's approval note, not as structured input.
- Knowledge base reindex deletes then inserts (not one transaction); vector similarity is computed in Node over every
  row, not with pgvector. Fix: versioned index with an atomic swap, pgvector HNSW index, stored tsvector with GIN.
- Each console agent creates its own Anthropic client (7 places); Bedrock or Vertex needs one client factory in
  apps/console/src/server/llm.ts. A gateway needs only ANTHROPIC_BASE_URL.
- Dispatch to GitHub is fire-and-forget; production would use a durable workflow (Temporal / Step Functions) with an
  idempotent run id.
- Identity is a demo persona cookie; production uses company SSO with roles.`;

const ASK_SOURCES = `Ask (this chat) answers from two separate knowledge stores, plus live data:
1. Product knowledge base (ABC Co's product: features, business rules, prices, help articles). Source: Markdown files
   with frontmatter in the client repo's kb/ folder (abc-marketplace/kb/), versioned with the app code and updated by the
   kb-curator subagent in the same pull request as each change. Stored for search in the kb_chunks Postgres table (Neon):
   one row per H2 section with text, audience, module and a Voyage voyage-3.5-lite embedding. Built by
   apps/console/src/server/kb-index.ts · reindexKb() (Reindex button on the Knowledge page). Searched with hybrid search:
   Postgres full text + vector similarity, merged by reciprocal rank fusion, reranked. Tools: search_knowledge,
   list_knowledge(store "product"). The story, plan and build agents use the same knowledge base.
2. Technical reference (the "tech chat" knowledge: how this platform itself works). Not in a database: it is code in
   the citizen-dev-agent repo, bundled into the deployed app and searched in memory. Two parts:
   a) the hand-written reference: apps/console/src/lib/architecture.ts (STEPS, AGENT_ARCH, PLATFORM; the Architecture
      page), apps/console/src/lib/trace-hood.ts (AGENT_HOOD, BUILD_HOOD, EVENT_HOOD; Under the hood) and
      apps/console/src/server/platform-docs.ts (facts, gaps), turned into entries by platformDocs() and keyword-searched
      by searchPlatformDocs(). Tool: platform_architecture.
   b) the code index: apps/console/scripts/code-index.ts parses the console, runner and kb-package source with the
      TypeScript parser before every build into src/generated/code-index.json (files, functions, line numbers, doc
      comments, source). Client-repo agent config (.claude/, CLAUDE.md, workflows) is read live from GitHub. Tool: read_code.
   A test (code-reader.test.ts) fails if the hand-written reference names a file or function that doesn't exist.
3. Live data, not a knowledge base: requests and the board (find_requests, get_request, board_summary) and customer
   feedback (search_feedback) from the console's Postgres tables.
No web search: Ask only reads these sources and cites them.`;

let cache: PlatformDoc[] | null = null;

export function platformDocs(): PlatformDoc[] {
  if (cache) return cache;
  const docs: PlatformDoc[] = [
    { id: "facts", title: "Measured facts and numbers", href: "/architecture#traces", text: FACTS },
    { id: "ask-sources", title: "Ask chat (tech chat) knowledge base: where its knowledge stores are and how they differ", href: "/architecture#agent-ask", text: ASK_SOURCES },
    { id: "gaps", title: "Known gaps, limitations and what's not built", href: "/architecture", text: GAPS },
    { id: "platform", title: "Platform at a glance: technology stack", href: "/architecture#platform", text: PLATFORM.map((t) => `- ${t.name}: ${t.role}`).join("\n") },
  ];
  for (const s of STEPS) {
    docs.push({
      id: `step:${s.id}`,
      title: s.title,
      href: `/architecture#${s.id}`,
      code: s.code,
      text: [
        s.purpose,
        list("How it works now", s.flow),
        list("Built with", s.now.map((t) => `${t.name}: ${t.role}`)),
        list("Code", s.code),
        list("In a production system", s.production.map((t) => `${t.name}: ${t.role}`)),
        list("How it can perform better", s.improve),
      ]
        .filter(Boolean)
        .join("\n"),
    });
  }
  for (const a of AGENT_ARCH) {
    docs.push({
      id: `agent:${a.id}`,
      title: `${a.name} (agent)`,
      href: `/architecture#agent-${a.id}`,
      text: [
        `Pattern: ${a.pattern}. Model: ${a.model}. Framework: ${a.framework}. Called by: ${a.calledBy}. How it runs: ${a.invocation}`,
        list("How it is built", a.built),
        list("In a production system", a.production.map((t) => `${t.name}: ${t.role}`)),
        list("How it can perform better", a.improve),
      ]
        .filter(Boolean)
        .join("\n"),
    });
  }
  for (const [id, h] of Object.entries(AGENT_HOOD)) {
    docs.push({ id: `call:${id}`, title: `${id} agent call under the hood (exact payload sent to the model)`, href: `/architecture#agent-${id === "feedback-triage" ? "feedback" : id}`, text: hoodText(h), code: h.code });
  }
  docs.push({ id: "call:build", title: "Build under the hood: dispatch, runner, Agent SDK, hooks, gates, pull request", href: "/architecture#build", text: hoodText(BUILD_HOOD), code: BUILD_HOOD.code });
  for (const [action, h] of Object.entries(EVENT_HOOD)) {
    docs.push({ id: `event:${action}`, title: `Workflow step: ${action.replace(/_/g, " ")}`, href: "/architecture", text: hoodText(h), code: h.code });
  }
  cache = docs;
  return docs;
}

const STOP = new Set(
  "the a an and or of to in on for is are be it this that how what why where when who does do can with from by as at we you our your i me my about into which there their they have has was will would could should".split(" "),
);

function terms(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_.-]+/)
    .map((t) => t.replace(/^[.-]+|[.-]+$/g, ""))
    .filter((t) => t.length > 1 && !STOP.has(t));
}

/** Keyword search with title weighting and simple stemming (plural/-ing/-ed), best first. */
export function searchPlatformDocs(query: string, limit = 4): PlatformDoc[] {
  const stem = (t: string) => t.replace(/(ing|ed|es|s)$/, "");
  const q = [...new Set(terms(query).map(stem))];
  if (!q.length) return [];
  const scored = platformDocs().map((d) => {
    const title = terms(d.title).map(stem);
    const body = terms(d.text).map(stem);
    let score = 0;
    for (const t of q) {
      const inTitle = title.filter((w) => w === t).length;
      const inBody = body.filter((w) => w === t).length;
      score += inTitle * 4 + Math.min(inBody, 6) + (inTitle || inBody ? 1 : 0) * 2;
    }
    return { d, score };
  });
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.d);
}

export function platformSource(d: PlatformDoc): AskSource {
  return { kind: "arch", id: d.id, label: d.title, href: d.href };
}
