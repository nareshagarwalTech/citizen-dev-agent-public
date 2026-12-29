/**
 * The admin's architecture reference: every step of the pipeline and every agent, each with what the prototype does
 * today (and the file that does it), what a production system would use, and how to make it perform better.
 * Plain data so the page stays a renderer and a test can check that every agent on /agents is covered here.
 */

export type Tech = { name: string; role: string };

export type ArchStep = {
  id: string;
  title: string;
  /** One line: what this step is for. */
  purpose: string;
  /** How it works today, in order. */
  flow: string[];
  now: Tech[];
  code: string[];
  production: Tech[];
  improve: string[];
};

export type AgentArch = {
  /** Matches lib/agents.ts AGENTS ids where the agent is listed there. */
  id: string;
  name: string;
  pattern: "Single call, structured output" | "Tool-use loop" | "Autonomous coding agent" | "Deterministic code" | "Tool server (MCP)";
  model: string;
  /** How it is built: prompt, inputs, output contract. */
  built: string[];
  framework: string;
  /** What starts it and how the call is made. */
  calledBy: string;
  invocation: string;
  production: Tech[];
  improve: string[];
};

export const PLATFORM: Tech[] = [
  { name: "Next.js 16 (App Router, React 19)", role: "Console UI, server components and server actions; the same app serves the API routes" },
  { name: "Vercel", role: "Hosts the console and the client app; a preview deploy for every pull request" },
  { name: "Postgres: Neon (deployed) / PGlite (local)", role: "Requests, stories, runs, knowledge chunks, LLM calls, audit log" },
  { name: "Drizzle ORM + migrations", role: "Typed schema and SQL; migrations run before every Vercel build" },
  { name: "Anthropic TypeScript SDK", role: "Every console agent: streaming, structured outputs (zod), prompt caching" },
  { name: "Claude Agent SDK", role: "The build agent that edits code, runs tests and delegates to subagents" },
  { name: "GitHub (Issues, Actions, PRs)", role: "Tracker, build runner (repository_dispatch) and code review" },
  { name: "Voyage AI", role: "Embeddings (voyage-3.5-lite, 1024 dimensions) and reranking (rerank-2.5-lite)" },
];

export const STEPS: ArchStep[] = [
  {
    id: "intake",
    title: "1 · Intake and input screening",
    purpose: "Get a business need into the system from wherever people already ask, and screen it before any model reads it.",
    flow: [
      "A request arrives from the console's New request form, a GitHub issue labelled story (picked up by the board poller), the Ask chat's proposed request, or grouped customer feedback.",
      "The input scanner checks the text with rules for prompt injection, secrets and personal data. Secrets block the request; personal data is redacted.",
      "Customer feedback is tagged and grouped by the feedback triage agent (Haiku) after the customer already has a reply.",
      "The request row is stored with its requester and an audit event; the board shows it in Preview.",
    ],
    now: [
      { name: "Next.js server actions", role: "The forms post straight to server code; no separate API" },
      { name: "Regex input scanner", role: "Injection phrases, key formats, emails and card numbers" },
      { name: "GitHub REST polling", role: "Board poller reads labelled issues and their status labels" },
      { name: "Passcode sign-in + persona cookie", role: "Demo identity; the Acting as switcher picks the role" },
    ],
    code: ["apps/console/src/app/requests/new", "apps/console/src/server/input-scanner.ts", "apps/console/src/server/tracker-sync.ts", "apps/console/src/server/feedback-agent.ts"],
    production: [
      { name: "SSO (Entra ID, Okta) with OIDC", role: "Roles come from identity-provider groups; no switcher" },
      { name: "Jira, ServiceNow, Slack or Teams webhooks", role: "Push instead of poll: requests arrive in seconds and no rate limit is spent" },
      { name: "Queue (SQS, Pub/Sub, Service Bus)", role: "Decouples intake from the agents, absorbs bursts, retries failures" },
      { name: "PII and injection classifiers", role: "Microsoft Presidio or Amazon Comprehend for PII; a model-based injection classifier next to the rules" },
    ],
    improve: [
      "Replace polling with GitHub and Jira webhooks (the webhook routes already exist under app/api/webhooks).",
      "Deduplicate: search open requests by embedding before creating a new one, and link duplicates.",
      "Run the scanner's rules and a small classifier together, and log every block for tuning.",
    ],
  },
  {
    id: "kb-ingestion",
    title: "2 · Knowledge base ingestion",
    purpose: "Turn the client's own documentation into searchable, citable sections the agents are grounded in.",
    flow: [
      "Source of truth: Markdown files in the client repo's kb/ folder, versioned with the code. Each file has frontmatter (id, title, audience, module, status, updated, related), validated with zod; deprecated files are skipped.",
      "Read: from the local checkout in development, or through the GitHub contents API when deployed.",
      "Parse: gray-matter splits frontmatter from the body.",
      "Chunk: one chunk per H2 section (the H1 intro is its own chunk); long sections are split on paragraph boundaries. Each chunk's text is the document title + heading path + section text, so a chunk makes sense on its own. Ids are stable: <docId>#<n>.",
      "Embed: Voyage voyage-3.5-lite, input_type document, 1024 dimensions, in batches of 64. Without a Voyage key the index is keyword-only.",
      "Store: the kb_chunks table in Postgres (content, audience, module, path, embedding as a real[] array). A reindex deletes the old rows and inserts the new set.",
      "Trigger: the Reindex button on the Knowledge page (admin action, audited), and the evals runner. The build agent's kb-curator subagent updates kb/ in the same pull request as the code, so knowledge changes are reviewed like code.",
    ],
    now: [
      { name: "Markdown + YAML frontmatter", role: "Docs-as-code in the client repo" },
      { name: "gray-matter + zod", role: "Parse and validate each document's metadata" },
      { name: "Heading-aware chunker", role: "@cda/kb chunkDoc: H2 sections, paragraph splits" },
      { name: "Voyage voyage-3.5-lite", role: "Document and query embeddings, 1024 dimensions" },
      { name: "Postgres real[] column", role: "Embeddings stored next to the text and metadata" },
    ],
    code: ["packages/kb/src/index.ts (parse, chunk, embed)", "apps/console/src/server/kb-index.ts (reindexKb)", "apps/console/src/server/app-repo.ts (readKbFiles)", "abc-marketplace/kb/"],
    production: [
      { name: "Event-driven ingestion", role: "Merge to main → webhook → queue → ingestion worker; no manual button" },
      { name: "Connectors (Confluence, SharePoint, Jira, Google Drive)", role: "LlamaIndex readers, Unstructured.io or Airbyte pull the docs that don't live in git, with their ACLs" },
      { name: "pgvector with an HNSW index", role: "Or a managed engine: OpenSearch / Elasticsearch hybrid, Azure AI Search, Vertex AI Search, Bedrock Knowledge Bases" },
      { name: "Contextual chunk headers", role: "A short model-written summary of where each chunk sits, prepended before embedding (contextual retrieval)" },
      { name: "Content hashes per chunk", role: "Re-embed only what changed; keep versions for rollback" },
    ],
    improve: [
      "Incremental: hash each chunk's content and embed only new or changed chunks, instead of re-embedding everything.",
      "Atomic swap: build the new index under a version number and switch in one transaction, so search never sees a half-written index.",
      "Store embeddings in a pgvector column with an HNSW index (today cosine similarity is computed in Node over every row).",
      "Add a stored tsvector column with a GIN index (today to_tsvector runs on every row per query).",
      "Freshness: flag documents whose updated date is older than the code they describe, and alert on unanswered questions.",
    ],
  },
  {
    id: "retrieval",
    title: "3 · Retrieval (hybrid search)",
    purpose: "Find the few sections that answer a question, with every ranking stage visible and access control applied first.",
    flow: [
      "Access control first: a customer reader only ever searches customer or both documents; internal readers see all.",
      "Keyword: Postgres full-text search, the query's words ORed (so partial matches rank), scored with ts_rank_cd, top 20.",
      "Vector: the query is embedded (input_type query) and compared by cosine similarity, top 20.",
      "Fuse: reciprocal-rank fusion (k = 60) merges the two lists, so neither score scale dominates.",
      "Rerank: Voyage rerank-2.5-lite, a cross-encoder, re-scores the fused candidates against the query.",
      "Return the top sections (8 for the story agent, 6 by default). The request stores a trace: each source's keyword, vector, fused and rerank positions, shown as Why these sources?",
      "Measured: retrieval evals compute recall@k and mean reciprocal rank against labelled questions.",
    ],
    now: [
      { name: "Postgres full-text (tsvector, ts_rank_cd)", role: "Keyword ranking" },
      { name: "Cosine similarity in Node", role: "Vector ranking over the stored embeddings" },
      { name: "Reciprocal-rank fusion", role: "@cda/kb reciprocalRankFusion" },
      { name: "Voyage rerank-2.5-lite", role: "Cross-encoder rerank" },
      { name: "MCP server (stdio)", role: "The same search for Claude Code and the build agent: search_kb, get_doc, list_docs" },
    ],
    code: ["apps/console/src/server/kb-index.ts (explainSearch)", "packages/kb/src/index.ts", "packages/kb/src/mcp-server.ts", "apps/console/src/app/kb/lab"],
    production: [
      { name: "Search engine with native hybrid", role: "OpenSearch, Elasticsearch, Azure AI Search or Vespa: BM25 + ANN + fusion in one query" },
      { name: "Query rewriting", role: "A small model expands acronyms and splits multi-part questions before search" },
      { name: "Remote MCP server (HTTP, OAuth)", role: "One governed knowledge endpoint for every agent and every developer's IDE" },
      { name: "Retrieval evals in CI", role: "Recall@k and MRR gate every change to chunking, models or ranking" },
    ],
    improve: [
      "Push the vector search into the database (pgvector <=> with HNSW) and keep only top-k rows in memory.",
      "Cache query embeddings and rerank results for repeated questions.",
      "Return parent sections (small-to-big): match on small chunks, give the model the surrounding section.",
    ],
  },
  {
    id: "story",
    title: "4 · Story writing and review",
    purpose: "Turn the request into a story with acceptance criteria, a risk tier and cited knowledge, then check it before a person sees it.",
    flow: [
      "Story agent (Sonnet) reads the request, the requester's answers, the top 8 internal sections and the repo's write-story skill; it returns either a story or clarifying questions, as zod-validated JSON.",
      "Hallucinated citations are removed: only section ids that were actually retrieved survive.",
      "In parallel: the reviewer agent (Haiku, a different model from the writer) scores testable, scoped, grounded and risk against the definition of ready; the verdict is computed from the scores, not taken from the model. The mockup agent draws the changed screen.",
      "Prebuild checks look for unsettled points (open questions, TBDs) before the product owner can approve.",
      "The product owner approves (optionally with a note that reaches the build) or asks Claude to redraft with fixes.",
    ],
    now: [
      { name: "Anthropic SDK messages.stream", role: "Streaming so long outputs don't time out" },
      { name: "Structured outputs (zodOutputFormat)", role: "The response is parsed against a zod schema" },
      { name: "Prompt caching", role: "System prompts and skills marked cache_control: ephemeral" },
      { name: "effort parameter", role: "medium for the story, low for reviewer and mockup" },
    ],
    code: ["apps/console/src/server/story-agent.ts", "apps/console/src/server/critic-agent.ts", "apps/console/src/server/prebuild.ts", "apps/console/src/server/requests.ts"],
    production: [
      { name: "LLM gateway (LiteLLM, Portkey, Kong AI)", role: "One place for keys, per-team budgets, rate limits, fallbacks and logging" },
      { name: "Claude on Amazon Bedrock or Google Vertex AI", role: "When data must stay in the company's cloud account and region" },
      { name: "Prompt registry and versioning", role: "Langfuse, Braintrust or PromptLayer: every prompt change evaluated before release" },
    ],
    improve: [
      "Run the reviewer's planted-flaw evals on every prompt change, not by hand.",
      "Cache the story draft per request text and answers so a redraft only re-runs what changed.",
      "Let the story agent call search itself (tool use) when the first 8 sections are not enough.",
    ],
  },
  {
    id: "mockup",
    title: "5 · Screen preview (mockup)",
    purpose: "Show the requester the changed screen before anything is approved, so 'is this what you meant?' is answered early.",
    flow: [
      "The mockup agent (Sonnet) reads the story, the real source of the affected screen and the app's colour tokens.",
      "It returns one self-contained HTML page with the new parts highlighted, plus plain-language notes.",
      "The HTML is sanitised (no scripts, event handlers, frames or URLs) and shown in a fully sandboxed iframe with a strict CSP.",
      "The requester accepts it or asks for changes; a revision is drawn with the feedback.",
    ],
    now: [
      { name: "Anthropic SDK + zod output", role: "HTML and notes as structured fields" },
      { name: "HTML sanitiser + sandboxed iframe", role: "Model output is never trusted as code" },
    ],
    code: ["apps/console/src/server/mockup-agent.ts", "apps/console/src/server/mockup.ts"],
    production: [
      { name: "Design-system rendering", role: "Compose real components (Storybook, the app's own library) instead of free HTML" },
      { name: "Figma via MCP", role: "Read the team's designs and write the proposed screen back for designers" },
    ],
    improve: ["Render with the app's real components in a throwaway preview, so the mockup is pixel-true.", "Cache mockups per story version."],
  },
  {
    id: "plan",
    title: "6 · Plan and tech review",
    purpose: "For medium and high risk, agree the approach, files and tests before any code is written.",
    flow: [
      "The plan agent (Sonnet) reads the approved story, the repo rules (cached), the source file list and the knowledge.",
      "It returns a structured plan: approach, files, a test per acceptance criterion, risks, out of scope, size.",
      "The tech lead approves; high risk needs a written approval note. The approved plan is handed to the build.",
    ],
    now: [{ name: "Anthropic SDK + zod output", role: "Plan only, no code" }],
    code: ["apps/console/src/server/plan-agent.ts", "apps/console/src/server/plan-schema.ts"],
    production: [
      { name: "Architecture decision records", role: "Approved plans saved next to the code as ADRs" },
      { name: "Code search (Sourcegraph, GitHub code search)", role: "The planner reads call sites, not just the file list" },
    ],
    improve: ["Give the planner read-only code tools (grep, read) so it plans from the code itself.", "Check the build's diff against the plan automatically (Stayed in plan)."],
  },
  {
    id: "build",
    title: "7 · Build (orchestrator + build agent)",
    purpose: "Implement the story test-first in the client repo, then prove it with checks the agent cannot fake.",
    flow: [
      "The console starts a run with a GitHub repository_dispatch; the agent workflow in the client repo checks out the code on an ubuntu-latest runner.",
      "The orchestrator (plain TypeScript) runs preflight and refuses high-risk work without an approval before spending any tokens.",
      "The build agent (Claude Agent SDK, Sonnet) runs with the repo's own CLAUDE.md, rules, skills, hooks and subagents (settingSources: project), permissionMode dontAsk and an allow-listed tool set.",
      "Hooks block protected paths, secrets, network calls and new dependencies; an idle watchdog stops a stuck session; a budget caps spend.",
      "Subagents: story-analyst, planner, test-engineer (tests first), reviewer, kb-curator (updates kb/).",
      "The orchestrator re-runs every gate itself (lint, types, unit tests, build, e2e, scope); up to 2 fix attempts.",
      "It commits, opens the pull request (draft + needs-human if anything fails) and reports cost and events back.",
    ],
    now: [
      { name: "GitHub Actions", role: "Ephemeral runner per build" },
      { name: "Claude Agent SDK (query)", role: "Agent loop, tools, subagents, skills and hooks" },
      { name: "Claude Code project config (.claude/)", role: "The same rules and skills developers use" },
      { name: "gh CLI + git", role: "Branch, commit, pull request" },
    ],
    code: ["packages/runner/src/run.ts", "packages/runner/src/agent.ts", "packages/runner/src/gates.ts", "abc-marketplace/.github/workflows/agent.yml", "abc-marketplace/.claude/"],
    production: [
      { name: "Sandboxed runners", role: "Self-hosted runners in a private network, or microVM sandboxes (Firecracker, gVisor; E2B, Modal)" },
      { name: "Claude Managed Agents", role: "Anthropic runs the agent loop and the sandbox; sessions, files and vault credentials" },
      { name: "Durable workflow engine (Temporal, Step Functions)", role: "Retries, timeouts and resumable runs instead of one long job" },
      { name: "OIDC short-lived credentials", role: "No long-lived tokens in the runner" },
    ],
    improve: [
      "Cache node_modules and Playwright browsers between runs (setup is a large share of build time).",
      "Run the gates in parallel jobs instead of one after another.",
      "Warm runners or a pool of pre-built sandboxes for the client repo.",
      "Limit concurrent builds per repo and queue the rest.",
    ],
  },
  {
    id: "verify",
    title: "8 · Verify: CI, preview and human gates",
    purpose: "Every change is checked by CI, deployed to a preview, and passed by people at code review, QA and UAT.",
    flow: [
      "CI in the client repo: lint, typecheck, unit tests (Vitest), end-to-end tests with accessibility checks (Playwright + axe).",
      "Vercel builds a preview for the pull request; the console reads the preview link from Vercel's PR comment.",
      "The request page shows that preview running, from the build until the merge, and loads each new version by itself.",
      "Code review (developer), QA (tester) and UAT (requester) each decide in the console; the stage advice agent (Haiku) suggests a verdict from the evidence: diff, tests, CI, criteria, history.",
      "Advice is cached against a hash of its evidence and only re-written when the evidence changes.",
      "A failed check shows the failed job's own log, with a re-run button for flaky ones; a bug filed by QA goes back to the build agent on the same pull request.",
    ],
    now: [
      { name: "GitHub Actions CI", role: "Lint, types, Vitest, Playwright + axe" },
      { name: "Vercel preview deployments", role: "One URL per pull request" },
      { name: "Stage advice agent", role: "Haiku with an evidence-basis hash" },
    ],
    code: ["abc-marketplace/.github/workflows/ci.yml", "apps/console/src/server/stage-advice-agent.ts", "apps/console/src/server/stage-evidence.ts", "apps/console/src/server/github.ts", "apps/console/src/server/live-preview.ts"],
    production: [
      { name: "Branch protection + CODEOWNERS", role: "Required checks and reviewers enforced by GitHub, not only by the console" },
      { name: "SAST and dependency scanning", role: "CodeQL or Semgrep; Dependabot or Snyk" },
      { name: "Visual regression", role: "Chromatic or Percy on the preview" },
      { name: "Seeded ephemeral environments", role: "Preview with realistic synthetic data and its own database branch" },
    ],
    improve: ["Shard e2e tests across runners.", "Run only the tests affected by the diff on fix attempts, full suite before merge."],
  },
  {
    id: "release",
    title: "9 · Merge and production deploy",
    purpose: "A person merges; production deploys from main; the console closes the request when the merge lands.",
    flow: [
      "The developer merges in GitHub (the console never merges).",
      "Vercel deploys main to production; the deploy status is posted on the merge commit.",
      "The board poller sees the merge and moves the request to Done; the issue is closed by 'Closes #n'.",
    ],
    now: [
      { name: "GitHub merge", role: "Human-only" },
      { name: "Vercel production deploy", role: "From main" },
      { name: "Commit statuses API", role: "Production deploy panel (needs Commit statuses: read)" },
    ],
    code: ["apps/console/src/server/github.ts (productionDeploy)", "apps/console/src/app/requests/[id]/pr-panels.tsx"],
    production: [
      { name: "Feature flags (LaunchDarkly, Unleash, OpenFeature)", role: "Ship dark, turn on per audience, kill switch" },
      { name: "Progressive delivery", role: "Canary or blue-green with automatic rollback on error rate" },
      { name: "Change management (ServiceNow)", role: "A change record created from the pull request for regulated releases" },
      { name: "DORA metrics", role: "Lead time, deploy frequency, change failure rate, time to restore" },
    ],
    improve: ["Watch error rates for 30 minutes after deploy and reopen the request on a regression."],
  },
  {
    id: "observe",
    title: "10 · Observability, cost and evals",
    purpose: "Know what every agent did, what it cost, and whether quality is holding.",
    flow: [
      "Every model call is logged to llm_calls (agent, model, tokens, cache reads and writes, time, cost) and tagged to its request through AsyncLocalStorage.",
      "Cost uses one price table for every agent; a request shows what each agent cost it.",
      "The audit log records every decision and admin action.",
      "Evals: story and reviewer cases with planted flaws (LLM as judge), retrieval recall@k and MRR, scenario runs (blocked, needs clarification, prompt injection).",
    ],
    now: [
      { name: "Postgres tables (llm_calls, audit)", role: "Queried by the LLM calls, Evals and Security pages" },
      { name: "Custom eval runner", role: "apps/console/src/evals" },
    ],
    code: ["apps/console/src/server/llm.ts", "apps/console/src/server/audit.ts", "apps/console/src/server/evals.ts", "apps/console/src/evals/run.ts"],
    production: [
      { name: "OpenTelemetry GenAI spans", role: "One trace from request to merged PR, exported to Datadog, Honeycomb or Grafana" },
      { name: "LLM observability (Langfuse, LangSmith, Datadog LLM Observability)", role: "Prompt, response, tool calls and scores per span" },
      { name: "Eval platform (Braintrust, promptfoo)", role: "Datasets, regression gates in CI, online scoring of production traffic" },
      { name: "Usage and Cost API + budgets", role: "Per-team spend, alerts before a cap" },
    ],
    improve: ["Sample production outputs into the eval set every week.", "Alert when an agent's cost or latency per call moves outside its normal range."],
  },
];

export const AGENT_ARCH: AgentArch[] = [
  {
    id: "ask",
    name: "Ask agent",
    pattern: "Tool-use loop",
    model: "Claude Haiku 5.5",
    built: [
      "System prompt with the rules for citing [kb:id] and never inventing facts.",
      "Ten tools defined as JSON schema and validated with zod: search_knowledge, platform_architecture, list_knowledge, read_code, find_requests, get_request, board_summary, search_feedback, propose_request, note_unanswered. None can change a request.",
      "A hand-written loop: call the model, run the tools it asks for, send the results back, up to 6 rounds.",
      "The last 10 messages of the thread are kept on the server; the question is screened first.",
    ],
    framework: "Anthropic TypeScript SDK (messages.stream with tools), custom loop",
    calledBy: "The Ask button on every page, through the console's live API route",
    invocation: "Synchronous, streamed to the browser; one call per round, cached tool definitions and system prompt",
    production: [
      { name: "Anthropic Tool Runner (betaZodTool)", role: "The SDK runs the loop and validates tool inputs" },
      { name: "Tools as an MCP server", role: "The same tools reused by Claude Code, Slack and Teams bots" },
      { name: "Alternatives", role: "LangGraph, Microsoft Agent Framework (Semantic Kernel), Google ADK, Amazon Bedrock Agents" },
    ],
    improve: ["Run independent tool calls in parallel.", "Keep a running summary instead of the last 10 messages."],
  },
  {
    id: "feedback",
    name: "Feedback triage agent",
    pattern: "Single call, structured output",
    model: "Claude Haiku 5.5",
    built: ["Input: one screened message plus the open groups (id, title, count).", "Output schema: type, sentiment, product area, summary, groupId or new group title.", "Only offered group ids are accepted."],
    framework: "Anthropic TypeScript SDK (messages.parse + zodOutputFormat)",
    calledBy: "Each new customer feedback item, after the customer has had a reply",
    invocation: "Background, one call per message",
    production: [
      { name: "Message Batches API", role: "Half price for feedback that can wait minutes" },
      { name: "Queue consumer", role: "SQS or Pub/Sub worker with retries and a dead-letter queue" },
    ],
    improve: ["Batch triage every few minutes.", "Re-cluster groups weekly with embeddings."],
  },
  {
    id: "story",
    name: "Story agent",
    pattern: "Single call, structured output",
    model: "Claude Sonnet 5.5, effort medium",
    built: [
      "System prompt + the client repo's write-story skill (the same skill developers use), cached.",
      "The request is wrapped as data, not instructions; answers and the top 8 retrieved sections are added.",
      "Output: a story (title, user story, acceptance criteria, risk tier, KB references) or questions; invented citations are dropped.",
    ],
    framework: "Anthropic TypeScript SDK (messages.stream + zodOutputFormat)",
    calledBy: "A new request, a redraft from the product owner, or answers from the requester",
    invocation: "Server-side after the form posts; the page shows progress live; reviewer and mockup run in parallel after it",
    production: [
      { name: "LLM gateway + prompt registry", role: "Versioned prompts, budgets, fallbacks" },
      { name: "Claude on Bedrock or Vertex AI", role: "Data residency" },
    ],
    improve: ["Give it a search tool for a second retrieval round.", "Evaluate every prompt change on the story eval set."],
  },
  {
    id: "critic",
    name: "Reviewer agent (critic)",
    pattern: "Single call, structured output",
    model: "Claude Haiku 5.5 (a different model from the writer)",
    built: [
      "Input: the story, the knowledge it was grounded in and the requester's own words.",
      "Output: four scores (testable, scoped, grounded, risk) and issues; the verdict is computed in code (ready only if every score is 4 or more and nothing blocks).",
      "Calibrated with planted flawed stories in the evals.",
    ],
    framework: "Anthropic TypeScript SDK (messages.stream + zodOutputFormat)",
    calledBy: "Every drafted or redrafted story, and the evals as LLM-as-judge",
    invocation: "In parallel with the mockup agent, right after the story",
    production: [
      { name: "Eval platform scorers", role: "The same judge reused online on production stories" },
      { name: "Panel of judges", role: "Two models or two prompts, disagreements sent to a person" },
    ],
    improve: ["Track agreement between the reviewer and the product owner's decisions."],
  },
  {
    id: "mockup",
    name: "Mockup agent",
    pattern: "Single call, structured output",
    model: "Claude Sonnet 5.5, effort low",
    built: ["Input: story, real screen source, colour tokens, requester feedback on a revision.", "Output: one HTML page + notes; sanitised and sandboxed before display."],
    framework: "Anthropic TypeScript SDK (messages.stream + zodOutputFormat)",
    calledBy: "A new story, a redraft, or the requester asking for changes",
    invocation: "In parallel with the reviewer",
    production: [{ name: "Design-system or Figma MCP rendering", role: "Real components instead of free HTML" }],
    improve: ["Cache per story version; skip when the change is not visible."],
  },
  {
    id: "plan",
    name: "Plan agent",
    pattern: "Single call, structured output",
    model: "Claude Sonnet 5.5, effort low",
    built: ["Input: approved story, repo rules (cached), source file list, knowledge.", "Output: approach, files, tests per criterion, risks, out of scope, size."],
    framework: "Anthropic TypeScript SDK (messages.stream + zodOutputFormat)",
    calledBy: "Approval of a medium or high risk story",
    invocation: "Server-side; the tech lead reviews the result",
    production: [{ name: "Read-only code tools or an Agent SDK planner", role: "Plans from the code, not just the file list" }],
    improve: ["Compare the build diff with the plan automatically."],
  },
  {
    id: "advice",
    name: "Stage advice agent",
    pattern: "Single call, structured output",
    model: "Claude Haiku 5.5, effort low",
    built: [
      "Input: the stage's evidence: story, preview, diff, tests, CI, bugs, decisions so far.",
      "Output: a verdict, reasons each tagged with its basis, what to check, and a per-criterion check.",
      "Cached against a hash of the evidence; written again only when the evidence changes.",
    ],
    framework: "Anthropic TypeScript SDK (messages.stream + zodOutputFormat)",
    calledBy: "Opening a request at a human stage (Preview, Story review, Code review, QA, UAT, Merge)",
    invocation: "On page load or through the live API, only if no advice matches the current evidence",
    production: [{ name: "Event-driven precompute", role: "Write advice when the evidence changes (CI finished, new push), not when a page opens" }],
    improve: ["Precompute on CI completion so the page never waits."],
  },
  {
    id: "orchestrator",
    name: "Orchestrator",
    pattern: "Deterministic code",
    model: "No model",
    built: ["Preflight, high-risk gate, budget, run the build agent, re-run every gate, up to 2 fix attempts, commit, PR, events."],
    framework: "Plain TypeScript (packages/runner)",
    calledBy: "repository_dispatch from the console (or workflow_dispatch by hand)",
    invocation: "A GitHub Actions job in the client repo",
    production: [
      { name: "Temporal or AWS Step Functions", role: "Durable, resumable steps with retries" },
      { name: "Managed Agents outcomes", role: "A grader iterates the agent until the checks pass" },
    ],
    improve: ["Parallel gates, cached dependencies, per-repo concurrency limits."],
  },
  {
    id: "build",
    name: "Build agent + subagents",
    pattern: "Autonomous coding agent",
    model: "Claude Sonnet 5.5",
    built: [
      "The Agent SDK's query() with settingSources ['project'], so it loads the client repo's CLAUDE.md, rules, skills, hooks and .claude/agents subagents.",
      "permissionMode dontAsk with an allow-list: Read, Grep, Glob, Edit, Write, allow-listed Bash, Skill, Task.",
      "Hooks (policy.mjs) block protected paths, secrets, network and new dependencies; a Stop hook runs the checks.",
      "Returns a structured report; the orchestrator does not trust it and re-checks everything.",
    ],
    framework: "Claude Agent SDK (TypeScript)",
    calledBy: "The orchestrator, inside the GitHub Actions job",
    invocation: "Long-running session (minutes), streamed events, budget and idle watchdog",
    production: [
      { name: "Claude Managed Agents", role: "Hosted loop and sandbox, no runner to maintain" },
      { name: "Claude Code GitHub Action", role: "The same agent triggered from issues and PR comments" },
      { name: "Alternatives", role: "OpenHands, GitHub Copilot coding agent, Devin" },
    ],
    improve: ["Pre-warmed sandboxes; smaller model for subagents that only read."],
  },
  {
    id: "kb-mcp",
    name: "Knowledge base MCP server",
    pattern: "Tool server (MCP)",
    model: "No model",
    built: ["Tools: search_kb(query, reader, limit), get_doc(id), list_docs(); read-only; access control by reader."],
    framework: "Model Context Protocol TypeScript SDK, stdio transport",
    calledBy: "Developers' Claude Code (client repo .mcp.json) and the build agent when CDA_KB_MCP=1",
    invocation: "Local process started by the MCP client",
    production: [{ name: "Remote MCP server (Streamable HTTP + OAuth)", role: "One governed endpoint, audited, behind SSO" }],
    improve: ["Serve it remotely with per-user access control from the identity provider."],
  },
];
