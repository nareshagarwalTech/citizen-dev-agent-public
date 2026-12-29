import { and, asc, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { kbChunks, requestEvents, requests, type AskSource, type RequestRow } from "@/db/schema";
import { getEnv } from "@/lib/env";
import { PLATFORM_DOC_MAX, platformDocs, platformSource, searchPlatformDocs } from "./platform-docs";
import { stageKpis, type StageMove } from "@/lib/stage-metrics";
import { BOARD_COLUMNS, nextStep, pendingSignoff, stageOf } from "@/lib/workflow";
import { searchFeedback } from "./feedback";
import { searchKb } from "./kb-index";
import { codeFiles, readCode, verifyCodeRef } from "./code-reader";

/**
 * The Ask chat's tools. Every one is read-only except propose_request, which only records a proposal: a person clicks
 * "Create request" to act on it. Each returns JSON for the model plus the sources the answer may cite and a short
 * note for the "what Claude looked at" trace.
 */

export type ToolResult = { content: string; sources: AskSource[]; note: string };

const keyOf = (r: Pick<RequestRow, "id" | "storyKey">) => r.storyKey ?? r.id.slice(0, 8);
const titleOf = (r: Pick<RequestRow, "story" | "text">) => r.story?.title ?? r.text.replace(/\s+/g, " ").slice(0, 90);
const requestSource = (r: Pick<RequestRow, "id" | "storyKey" | "story" | "text">): AskSource => ({
  kind: "request",
  id: r.id,
  label: `${keyOf(r)} · ${titleOf(r)}`,
  href: `/requests/${r.id}`,
});

export const TOOL_INPUTS = {
  search_knowledge: z.object({ query: z.string().min(2).max(300) }),
  platform_architecture: z.object({ query: z.string().min(2).max(300) }),
  list_knowledge: z.object({ store: z.enum(["product", "technical", "both"]).optional() }),
  read_code: z
    .object({ path: z.string().min(2).max(200).optional(), symbol: z.string().min(2).max(100).optional(), query: z.string().min(2).max(200).optional() })
    .refine((v) => v.path || v.symbol || v.query, "Give a path, a symbol or a query"),
  find_requests: z.object({
    text: z.string().max(200).optional(),
    stage: z.enum(BOARD_COLUMNS.map((c) => c.id) as [string, ...string[]]).optional(),
    limit: z.number().int().min(1).max(20).optional(),
  }),
  get_request: z.object({ key: z.string().min(2).max(60) }),
  board_summary: z.object({}),
  search_feedback: z.object({ query: z.string().max(200), days: z.number().int().min(1).max(365).optional() }),
  propose_request: z.object({ text: z.string().min(20).max(2_000), reason: z.string().max(300) }),
  note_unanswered: z.object({ question: z.string().min(3).max(500) }),
};
export type ToolName = keyof typeof TOOL_INPUTS;

/** Tool definitions for the Messages API (JSON Schema from the same zod schemas that validate the input). */
export const TOOL_DEFS: Array<{ name: ToolName; description: string }> = [
  {
    name: "search_knowledge",
    description:
      "Search ABC Co's product knowledge base (features, business rules, prices, architecture, support articles). Returns the best sections with ids to cite. Use for any 'how does X work', 'what is the rule for Y' question.",
  },
  {
    name: "platform_architecture",
    description:
      "Search this platform's own technical reference (the Citizen Dev Agent itself, not ABC Co's product): how each step and agent works, the exact payload sent to the model, the build runner and Claude Agent SDK, hooks and gates, knowledge-base ingestion and hybrid search, evals, cost logging, data model, deployment; where each piece lives in code (file · function); what to change at design time or run time; what a production or enterprise system would use; measured numbers; and known gaps. Use for any technical or architecture question about the platform or how to change it. Several searches with different words are fine.",
  },
  {
    name: "list_knowledge",
    description:
      "List everything Ask can answer from: store 'product' = every document in ABC Co's product knowledge base (title, module, audience, sections); 'technical' = every section of the platform's technical reference plus a summary of the indexed source code; 'both' (default). Use when someone asks what the knowledge base contains, for a table of contents, or 'give me all the knowledge'.",
  },
  {
    name: "read_code",
    description:
      "Read this platform's actual source code (the code that is deployed now): symbol = a function, type or constant name → its source with line numbers; path = a file → its outline (every function with line and doc comment); query = words → matching functions. Paths: apps/console/src/..., packages/runner/src/..., packages/kb/src/...; abc-marketplace/... reads the client repo's CLAUDE.md, .claude/ (rules, skills, hooks, agents, settings.json) and .github/workflows/ live from GitHub. Use it after platform_architecture to confirm and quote the real code, or whenever someone asks what the code actually does.",
  },
  {
    name: "find_requests",
    description:
      "List change requests on the delivery board, newest first, optionally filtered by words in the title/text and by stage id (intake, preview, story_review, tech_review, build, code_review, qa, uat, merge, done, attention).",
  },
  { name: "get_request", description: "Full detail of one request by its key (e.g. GH-14 or ABC-3) or id: story, acceptance criteria, stage, who acts next, pull request and recent timeline." },
  { name: "board_summary", description: "How many requests are in each board stage, the oldest wait, and how many are over the stage's target time." },
  {
    name: "search_feedback",
    description: "Search customer feedback (grouped by theme) from the marketplace's Send feedback button: counts, product areas, types and sample messages. Use for 'what are customers asking for / complaining about'.",
  },
  {
    name: "propose_request",
    description:
      "Propose a new change request when the user asks to draft or raise one. Write the request as the user would ask it, in plain business words. This does not create anything: the user sees a card and decides.",
  },
  { name: "note_unanswered", description: "Record a product question the knowledge base could not answer, so the team can add the missing documentation. Call it before saying you don't know." },
];

export async function searchKnowledgeTool(db: Db, input: z.infer<(typeof TOOL_INPUTS)["search_knowledge"]>): Promise<ToolResult> {
  const hits = await searchKb(db, input.query, { reader: "internal", limit: 6, voyageKey: getEnv().VOYAGE_API_KEY });
  return {
    content: JSON.stringify(hits.map((h) => ({ id: h.id, doc: h.docTitle, heading: h.heading, audience: h.audience, text: h.content.slice(0, 1_800) }))),
    sources: hits.map((h) => ({ kind: "kb", id: h.id, label: h.heading ? `${h.docTitle} › ${h.heading}` : h.docTitle })),
    note: `${hits.length} knowledge section${hits.length === 1 ? "" : "s"} for “${input.query}”`,
  };
}

export async function findRequestsTool(db: Db, input: z.infer<(typeof TOOL_INPUTS)["find_requests"]>): Promise<ToolResult> {
  const rows = await db.select().from(requests).where(isNull(requests.deletedAt)).orderBy(desc(requests.updatedAt)).limit(500);
  const words = (input.text ?? "").toLowerCase().split(/\W+/).filter((w) => w.length > 2);
  const statuses = input.stage ? (BOARD_COLUMNS.find((c) => c.id === input.stage)?.statuses ?? []) : null;
  const matches = rows
    .filter((r) => !statuses || (statuses as string[]).includes(r.status))
    .filter((r) => !words.length || words.every((w) => `${titleOf(r)} ${r.text} ${keyOf(r)}`.toLowerCase().includes(w)))
    .slice(0, input.limit ?? 10);
  return {
    content: JSON.stringify(
      matches.map((r) => ({
        key: keyOf(r),
        title: titleOf(r),
        stage: stageOf(r.status)?.label ?? r.status,
        status: r.status,
        next: nextStep({ ...r, signoffPending: pendingSignoff(r.signoff) }),
        requester: r.requester,
        risk: r.story?.riskTier ?? null,
        updated: r.updatedAt.toISOString(),
        pr: r.prUrl,
      })),
    ),
    sources: matches.map(requestSource),
    note: `${matches.length} request${matches.length === 1 ? "" : "s"}${input.stage ? ` in ${input.stage}` : ""}${input.text ? ` matching “${input.text}”` : ""}`,
  };
}

export async function getRequestTool(db: Db, input: z.infer<(typeof TOOL_INPUTS)["get_request"]>): Promise<ToolResult> {
  const key = input.key.trim();
  const isUuid = /^[0-9a-f-]{36}$/i.test(key);
  const [r] = await db
    .select()
    .from(requests)
    .where(and(isNull(requests.deletedAt), isUuid ? eq(requests.id, key) : or(sql`lower(${requests.storyKey}) = lower(${key})`, sql`${requests.id}::text like ${`${key.toLowerCase()}%`}`)))
    .limit(1);
  if (!r) return { content: JSON.stringify({ error: `No request with key ${key}.` }), sources: [], note: `no request ${key}` };
  const events = await db.select().from(requestEvents).where(eq(requestEvents.requestId, r.id)).orderBy(asc(requestEvents.at));
  return {
    content: JSON.stringify({
      key: keyOf(r),
      title: titleOf(r),
      request: r.text.slice(0, 1_500),
      requester: r.requester,
      stage: stageOf(r.status)?.label ?? r.status,
      status: r.status,
      next: nextStep({ ...r, signoffPending: pendingSignoff(r.signoff) }),
      story: r.story
        ? { userStory: r.story.userStory, acceptanceCriteria: r.story.acceptanceCriteria, riskTier: r.story.riskTier, outOfScope: r.story.outOfScope }
        : null,
      plan: r.plan ? { approach: r.plan.approach, files: r.plan.changes.map((c) => c.path) } : null,
      pr: r.prUrl,
      created: r.createdAt.toISOString(),
      timeline: events.slice(-15).map((e) => ({ at: e.at.toISOString(), who: e.actor, did: e.action, note: e.note?.slice(0, 200) ?? null })),
    }),
    sources: [requestSource(r)],
    note: `request ${keyOf(r)}`,
  };
}

export async function boardSummaryTool(db: Db): Promise<ToolResult> {
  const [all, moves] = await Promise.all([
    db.select({ id: requests.id, status: requests.status, createdAt: requests.createdAt }).from(requests).where(isNull(requests.deletedAt)),
    db.select({ requestId: requestEvents.requestId, at: requestEvents.at, toStatus: requestEvents.toStatus }).from(requestEvents).where(isNotNull(requestEvents.toStatus)),
  ]);
  const kpis = stageKpis(all, moves as StageMove[], new Date());
  const stages = BOARD_COLUMNS.map((c) => ({
    stage: c.label,
    id: c.id,
    waiting: all.filter((r) => (c.statuses as string[]).includes(r.status)).length,
    oldestHours: kpis[c.id]?.oldestHours === null || kpis[c.id]?.oldestHours === undefined ? null : Math.round(kpis[c.id].oldestHours!),
    overTarget: kpis[c.id]?.overTarget ?? 0,
    targetHours: kpis[c.id]?.targetHours ?? null,
  }));
  return { content: JSON.stringify({ total: all.length, stages }), sources: [], note: "board summary" };
}

export async function searchFeedbackTool(db: Db, input: z.infer<(typeof TOOL_INPUTS)["search_feedback"]>): Promise<ToolResult> {
  const groups = await searchFeedback(db, input.query, input.days ?? 90);
  return {
    content: JSON.stringify(groups),
    sources: groups.map((g) => ({ kind: "feedback", id: g.id, label: `Feedback: ${g.title} (${g.count})`, href: `/feedback${g.status === "open" ? "" : `?status=${g.status}`}` })),
    note: `${groups.length} feedback group${groups.length === 1 ? "" : "s"}${input.query ? ` about “${input.query}”` : ""}`,
  };
}

export async function platformArchitectureTool(input: z.infer<(typeof TOOL_INPUTS)["platform_architecture"]>): Promise<ToolResult> {
  const docs = searchPlatformDocs(input.query, 4);
  return {
    content: JSON.stringify(docs.length ? docs.map((d) => ({ id: d.id, title: d.title, text: d.text.slice(0, PLATFORM_DOC_MAX), code_locations: (d.code ?? []).flatMap((r) => verifyCodeRef(r).found) })) : { found: 0, hint: "Try other words: an agent name, a file, or a step (story, build, gates, hooks, retrieval, evals, cost)." }),
    sources: docs.map(platformSource),
    note: `${docs.length} reference section${docs.length === 1 ? "" : "s"}`,
  };
}

export async function readCodeTool(input: z.infer<(typeof TOOL_INPUTS)["read_code"]>): Promise<ToolResult> {
  const r = await readCode(input);
  return { content: JSON.stringify(r.result), sources: r.sources, note: r.note };
}

export async function listKnowledgeTool(db: Db, input: z.infer<(typeof TOOL_INPUTS)["list_knowledge"]>): Promise<ToolResult> {
  const store = input.store ?? "both";
  const out: Record<string, unknown> = {};
  if (store !== "technical") {
    const rows = await db
      .select({ docId: kbChunks.docId, title: kbChunks.docTitle, module: kbChunks.module, audience: kbChunks.audience, path: kbChunks.path, sections: sql<number>`count(*)::int` })
      .from(kbChunks)
      .groupBy(kbChunks.docId, kbChunks.docTitle, kbChunks.module, kbChunks.audience, kbChunks.path)
      .orderBy(asc(kbChunks.module), asc(kbChunks.docTitle));
    out.product_knowledge_base = {
      stored: "kb_chunks table in Postgres, built from abc-marketplace/kb/*.md",
      documents: rows.length,
      sections: rows.reduce((n, r) => n + r.sections, 0),
      list: rows.map((r) => ({ id: r.docId, title: r.title, module: r.module, audience: r.audience, path: `abc-marketplace/${r.path.replace(/^abc-marketplace\//, "")}`, sections: r.sections })),
    };
  }
  if (store !== "product") {
    const files = codeFiles();
    const areas = new Map<string, number>();
    for (const f of files) {
      const area = f.path.split("/").slice(0, f.path.startsWith("apps/") ? 5 : 3).join("/");
      areas.set(area, (areas.get(area) ?? 0) + 1);
    }
    out.technical_reference = {
      stored: "code in the citizen-dev-agent repo, bundled into the app (no database)",
      sections: platformDocs().map((d) => ({ id: d.id, title: d.title })),
      code_index: { files: files.length, symbols: files.reduce((n, f) => n + f.symbols.length, 0), areas: Object.fromEntries(areas) },
    };
  }
  const n = (out.product_knowledge_base as { documents?: number } | undefined)?.documents;
  return {
    content: JSON.stringify(out),
    sources: store !== "product" ? [{ kind: "arch", id: "ask-sources", label: "Ask's knowledge stores", href: "/architecture#agent-ask" }] : [],
    note: [n !== undefined ? `${n} product documents` : "", store !== "product" ? `${platformDocs().length} reference sections` : ""].filter(Boolean).join(" and "),
  };
}
