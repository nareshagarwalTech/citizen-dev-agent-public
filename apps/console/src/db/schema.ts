import { doublePrecision, index, integer, jsonb, pgTable, real, serial, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { RunEvent, WorkItem } from "@cda/runner/schemas";
import type { RequestStatus } from "@/lib/workflow";
import type { StoredPlan } from "@/server/plan-schema";
import type { RetrievalTrace } from "@/server/kb-index";
import type { Critique } from "@/server/critic-schema";
import type { Finding } from "@/server/input-scanner";
import type { Mockup } from "@/server/mockup";
import type { StageAdvice } from "@/server/stage-advice-schema";
import type { StoryAssessment, StoryDraft, StoryQuestion } from "@/server/story-schema";

/** A business request and its journey: story → approvals → Claude builds → review, QA, UAT → merged. */
export const requests = pgTable("requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  requester: text("requester").notNull(),
  source: text("source").notNull().default("console"),
  text: text("text").notNull(),
  status: text("status").$type<RequestStatus>().notNull().default("drafting"),
  story: jsonb("story").$type<StoryDraft>(),
  questions: jsonb("questions").$type<StoryQuestion[]>(),
  answers: jsonb("answers").$type<Array<{ question: string; answer: string }>>().notNull().default([]),
  concerns: jsonb("concerns").$type<string[]>().notNull().default([]),
  kbContext: jsonb("kb_context").$type<string[]>().notNull().default([]),
  storyKey: text("story_key"),
  jiraUrl: text("jira_url"),
  approvedBy: text("approved_by"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  planApprovedBy: text("plan_approved_by"),
  prUrl: text("pr_url"),
  prBranch: text("pr_branch"),
  storyCostUsd: doublePrecision("story_cost_usd").notNull().default(0),
  plan: jsonb("plan").$type<StoredPlan>(),
  /** How the story's knowledge was found: each source's keyword, vector, fused and rerank positions. */
  retrieval: jsonb("retrieval").$type<RetrievalTrace>(),
  /** The reviewer agent's verdict on the drafted story (generator → critic). */
  critique: jsonb("critique").$type<Critique>(),
  /** The mockup agent's preview of the changed screen (sanitised HTML), checked by the requester before review. */
  mockup: jsonb("mockup").$type<Mockup>(),
  /** What the input scanner found in the request text (injection attempts; PII is redacted before storing). */
  flags: jsonb("flags").$type<Finding[]>().notNull().default([]),
  planCostUsd: doublePrecision("plan_cost_usd").notNull().default(0),
  mergedAt: timestamp("merged_at", { withTimezone: true }),
  /** The story agent's verdict on the request: complexity, clarity, and whether to split it. Updated on every redraft. */
  assessment: jsonb("assessment").$type<StoryAssessment>(),
  /** Claude's advice for the current stage's owner. Written once per stage (or on refresh), so views don't cost model calls. */
  advice: jsonb("advice").$type<StageAdvice>(),
  /** A sign-off the tech lead asked for in tech review (e.g. privacy), and the answer once given. */
  signoff: jsonb("signoff").$type<Signoff>(),
  /** For a part of a split request: the request it was split from (that one is discarded once split). */
  splitFrom: uuid("split_from"),
  /** For a part of a split request: its position, 1-based, and how many parts there are. */
  splitPart: jsonb("split_part").$type<{ index: number; of: number; title: string }>(),
  /** Set when someone deleted the story. The row stays, so it can be restored and its costs and history still add up. */
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  deletedBy: text("deleted_by"),
});

export type Signoff = {
  askedBy: string;
  to: string;
  question: string;
  at: string;
  answer?: { decision: "approved" | "declined"; note: string; at: string };
};

/** The request's timeline: every stage change and decision, with who made it and in which role. */
export const requestEvents = pgTable(
  "request_events",
  {
    id: serial("id").primaryKey(),
    requestId: uuid("request_id")
      .notNull()
      .references(() => requests.id),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actor: text("actor").notNull(),
    role: text("role").notNull(),
    action: text("action").notNull(),
    fromStatus: text("from_status"),
    toStatus: text("to_status"),
    note: text("note"),
  },
  (t) => [index("request_events_request_idx").on(t.requestId, t.id)],
);

export const runs = pgTable(
  "runs",
  {
    id: text("id").primaryKey(),
    requestId: uuid("request_id").references(() => requests.id),
    kind: text("kind").$type<"story" | "bug">().notNull(),
    mode: text("mode").$type<"local" | "github">().notNull(),
    workItem: jsonb("work_item").$type<WorkItem>().notNull(),
    status: text("status").notNull().default("queued"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    turns: integer("turns").notNull().default(0),
    prUrl: text("pr_url"),
    startedBy: text("started_by").notNull(),
    /** Where the build's time went (from the runner) and how long the GitHub workflow took end to end. */
    metrics: jsonb("metrics").$type<RunMetrics>(),
  },
  (t) => [index("runs_request_idx").on(t.requestId)],
);

export const runEvents = pgTable(
  "run_events",
  {
    id: serial("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => runs.id),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    event: jsonb("event").$type<RunEvent>().notNull(),
  },
  (t) => [index("run_events_run_idx").on(t.runId, t.id)],
);

/** Retrievable sections of the client's kb/. Embeddings are optional (keyword search works without). */
export const kbChunks = pgTable(
  "kb_chunks",
  {
    id: text("id").primaryKey(),
    docId: text("doc_id").notNull(),
    docTitle: text("doc_title").notNull(),
    heading: text("heading").notNull(),
    audience: text("audience").$type<"internal" | "customer" | "both">().notNull(),
    module: text("module").notNull(),
    path: text("path").notNull(),
    content: text("content").notNull(),
    embedding: real("embedding").array(),
    indexedAt: timestamp("indexed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("kb_chunks_audience_idx").on(t.audience)],
);

/** Who did what, when: approvals, runs started, Jira sync, sign-ins. */
export const auditLog = pgTable("audit_log", {
  id: serial("id").primaryKey(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  target: text("target"),
  detail: jsonb("detail").$type<Record<string, unknown>>(),
});

/** Every eval run (story, chat, retrieval, judge, red team), so results and trends survive deploys. */
export const evalRuns = pgTable(
  "eval_runs",
  {
    id: serial("id").primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    suite: text("suite").notNull(),
    startedBy: text("started_by").notNull(),
    /** Models and settings the run used, so a change in score can be tied to a change in setup. */
    config: jsonb("config").$type<Record<string, unknown>>().notNull(),
    /** Headline numbers, e.g. { passed, cases } or { "recall@5": { keyword, hybrid } }. */
    summary: jsonb("summary").$type<Record<string, unknown>>().notNull(),
    results: jsonb("results").$type<unknown[]>().notNull(),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
  },
  (t) => [index("eval_runs_suite_idx").on(t.suite, t.at)],
);

/** Every model call the console makes: which agent, model, tokens (incl. prompt-cache hits), latency and cost. */
export const llmCalls = pgTable(
  "llm_calls",
  {
    id: serial("id").primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    agent: text("agent").notNull(),
    /** The request the call was made for, when there is one (see withRequest in server/llm.ts). */
    requestId: uuid("request_id"),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    ms: integer("ms").notNull(),
    costUsd: doublePrecision("cost_usd").notNull(),
    outcome: text("outcome").notNull().default("ok"),
  },
  (t) => [index("llm_calls_at_idx").on(t.at), index("llm_calls_request_idx").on(t.requestId)],
);

/**
 * What one model call sent and got back, for the under-the-hood view. Secrets and personal data are masked before
 * saving, long parts are cut, and rows are deleted after 30 days (server/call-capture.ts).
 */
export const llmCallTexts = pgTable(
  "llm_call_texts",
  {
    callId: integer("call_id")
      .primaryKey()
      .references(() => llmCalls.id, { onDelete: "cascade" }),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    system: text("system").notNull(),
    input: text("input").notNull(),
    output: text("output").notNull(),
    /** Length of each part before it was cut. */
    chars: jsonb("chars").$type<{ system: number; input: number; output: number }>().notNull(),
    settings: jsonb("settings").$type<{ maxTokens: number; effort: string | null; structured: boolean; systemCached: boolean }>().notNull(),
    /** The knowledge search whose sections went into the prompt, when the agent ran one. */
    retrieval: jsonb("retrieval").$type<RetrievalTrace>(),
    /** How many secrets and personal details were masked. */
    hidden: integer("hidden").notNull().default(0),
  },
  (t) => [index("llm_call_texts_at_idx").on(t.at)],
);

export type LlmCallTextRow = typeof llmCallTexts.$inferSelect;
export type RequestRow = typeof requests.$inferSelect;
export type LlmCallRow = typeof llmCalls.$inferSelect;
export type EvalRunRow = typeof evalRuns.$inferSelect;
export type RunRow = typeof runs.$inferSelect;
export type RequestEventRow = typeof requestEvents.$inferSelect;

/**
 * A question the internal Ask chat could not answer from the knowledge base (PII redacted). Older rows came from the
 * retired customer help chat. Grouped on the
 * Knowledge screen by `questionKey`; "Fix the knowledge" links the group to a request, "Dismiss" closes it.
 */
export const chatGaps = pgTable(
  "chat_gaps",
  {
    id: serial("id").primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    question: text("question").notNull(),
    /** The question normalised (lower case, words only) so repeats of the same question group together. */
    questionKey: text("question_key").notNull(),
    answer: text("answer").notNull(),
    /** "no_answer": the knowledge doesn't cover it. "feature": the customer wants something not offered yet. */
    kind: text("kind").$type<"no_answer" | "feature">().notNull(),
    featureRequest: text("feature_request"),
    /** Knowledge sections the search found (and the bot judged not enough), to show what was nearly there. */
    nearest: jsonb("nearest").$type<Array<{ id: string; title: string; heading: string }>>().notNull().default([]),
    requestId: uuid("request_id"),
    dismissedBy: text("dismissed_by"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (t) => [index("chat_gaps_key_idx").on(t.questionKey), index("chat_gaps_at_idx").on(t.at)],
);

/** Customer feedback sent from the marketplace's "Send feedback" button. Text is screened (PII redacted) on arrival. */
export const feedback = pgTable(
  "feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    text: text("text").notNull(),
    /** The marketplace page it was sent from, e.g. /quote. */
    page: text("page").notNull(),
    /** What the customer picked: an idea, a problem or other. */
    kind: text("kind").$type<FeedbackKind>().notNull(),
    /** Only when the customer asked for a reply. Never sent to a model. */
    contactEmail: text("contact_email"),
    flags: jsonb("flags").$type<Finding[]>().notNull().default([]),
    /** The triage agent's tags; null until triaged (or when no model is configured). */
    tags: jsonb("tags").$type<FeedbackTags>(),
    groupId: uuid("group_id"),
  },
  (t) => [index("feedback_at_idx").on(t.at), index("feedback_group_idx").on(t.groupId)],
);

/** Similar feedback grouped together by the triage agent, so the product owner decides once per theme. */
export const feedbackGroups = pgTable(
  "feedback_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    title: text("title").notNull(),
    summary: text("summary").notNull().default(""),
    status: text("status").$type<"open" | "in_request" | "dismissed">().notNull().default("open"),
    requestId: uuid("request_id"),
    closedBy: text("closed_by"),
    closedNote: text("closed_note"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (t) => [index("feedback_groups_status_idx").on(t.status, t.updatedAt)],
);

export type FeedbackKind = "idea" | "problem" | "other";
export type FeedbackTags = {
  type: "bug" | "idea" | "complaint" | "praise" | "question";
  sentiment: "negative" | "neutral" | "positive";
  module: string;
  summary: string;
};
export type FeedbackRow = typeof feedback.$inferSelect;
export type FeedbackGroupRow = typeof feedbackGroups.$inferSelect;

/** An internal Ask conversation. Kept on the server, so the history the model sees can't be forged by the browser. */
export const askThreads = pgTable("ask_threads", {
  id: uuid("id").primaryKey().defaultRandom(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  /** The signed-in user who started it. */
  owner: text("owner").notNull(),
  title: text("title").notNull(),
});

export const askMessages = pgTable(
  "ask_messages",
  {
    id: serial("id").primaryKey(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => askThreads.id),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    role: text("role").$type<"user" | "assistant">().notNull(),
    content: text("content").notNull(),
    /** What the agent looked at to answer: tool calls with a short result note, and the sources it can cite. */
    trace: jsonb("trace").$type<AskTrace>(),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
  },
  (t) => [index("ask_messages_thread_idx").on(t.threadId, t.at)],
);

export type AskSource = { kind: "kb" | "request" | "feedback" | "arch" | "code"; id: string; label: string; href?: string };
export type AskProposal = { text: string; reason: string; createdRequestId?: string };
export type AskTrace = {
  tools: Array<{ name: string; input: Record<string, unknown>; note: string }>;
  sources: AskSource[];
  proposal?: AskProposal;
  unanswered?: boolean;
};
export type AskMessageRow = typeof askMessages.$inferSelect;

/** A build's timing: Claude working, the checks, the runner's whole run, and the GitHub workflow (queue and setup included). */
export type RunMetrics = {
  /** The runner's own outcome (pr_opened, needs_clarification, blocked, escalated, failed), finer than the run's status. */
  agentStatus?: string;
  agentMs?: number; gatesMs?: number; totalMs?: number; workflowMs?: number; attempts?: number; model?: string };
