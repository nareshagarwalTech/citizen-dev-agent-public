/**
 * The agents in the system and how they hand off. Shown on /agents so the architecture can be walked through live,
 * each with the file to open.
 */
export type AgentInfo = {
  id: string;
  name: string;
  kind: "llm" | "agent-sdk" | "deterministic";
  model: string;
  job: string;
  inputs: string;
  outputs: string;
  tools: string;
  guardrails: string[];
  code: string;
};

export const AGENTS: AgentInfo[] = [
  {
    id: "ask",
    name: "Ask agent (internal chat)",
    kind: "llm",
    model: "Claude Haiku 5.5 (fast, cheap)",
    job: "Answers staff questions about the product, the delivery board and customer feedback; proposes requests for a person to create.",
    inputs: "Question + last 10 messages of the conversation (stored on the server)",
    outputs: "Answer text with [kb:id] citations; trace of tool calls; optional proposed request",
    tools: "search_knowledge, find_requests, get_request, board_summary, search_feedback, propose_request, note_unanswered (all read-only)",
    guardrails: ["Read-only tools; a person clicks Create request", "Tool input validated with zod", "Only retrieved, cited sections listed", "Customer emails never returned to the model", "Max 6 tool rounds"],
    code: "apps/console/src/server/ask-agent.ts",
  },
  {
    id: "feedback",
    name: "Feedback triage agent",
    kind: "llm",
    model: "Claude Haiku 5.5 (fast, cheap)",
    job: "Tags each customer feedback message and files it into the open group with the same need, or names a new group.",
    inputs: "One screened feedback message + the open groups (id, title, count)",
    outputs: "Structured: type, sentiment, product area, summary, groupId or new group title",
    tools: "None",
    guardrails: ["Runs after the customer gets a response", "Only offered group ids accepted", "Reply email never sent to the model", "Daily cap on feedback"],
    code: "apps/console/src/server/feedback-agent.ts",
  },
  {
    id: "story",
    name: "Story agent",
    kind: "llm",
    model: "Claude Sonnet 5.5",
    job: "Turns a business request into a grounded story with acceptance criteria and a risk tier, or asks questions.",
    inputs: "Request + answers + top 8 internal sections (hybrid + rerank) + the repo's write-story skill",
    outputs: "Structured: story | questions, concerns, KB references",
    tools: "None",
    guardrails: ["Hallucinated citations removed", "Request wrapped as data, not instructions", "Same skill developers use"],
    code: "apps/console/src/server/story-agent.ts",
  },
  {
    id: "critic",
    name: "Reviewer agent (critic)",
    kind: "llm",
    model: "Claude Haiku 5.5 (a different model from the writer)",
    job: "Reviews each drafted story against the definition of ready before the product owner sees it; also the LLM-as-judge in evals.",
    inputs: "The story + the knowledge it was grounded in",
    outputs: "Verdict, 4 scores (testable, scoped, grounded, risk), issues",
    tools: "None",
    guardrails: ["Never edits the story", "Calibrated with planted flawed stories in evals"],
    code: "apps/console/src/server/critic-agent.ts",
  },
  {
    id: "mockup",
    name: "Mockup agent",
    kind: "llm",
    model: "Claude Sonnet 5.5",
    job: "Shows the requester what the changed screen could look like before anyone approves it, so \"is this what you meant?\" is answered early.",
    inputs: "The story + the real source of the affected screen + the app's colour tokens (+ requester feedback on a revision)",
    outputs: "One self-contained HTML page with new parts highlighted, and plain-language notes",
    tools: "None",
    guardrails: ["Output sanitised (no scripts, handlers, frames or URLs) + strict CSP", "Shown in a fully sandboxed iframe", "Labelled illustrative; acceptance criteria still decide"],
    code: "apps/console/src/server/mockup-agent.ts, mockup.ts",
  },
  {
    id: "plan",
    name: "Plan agent",
    kind: "llm",
    model: "Claude Sonnet 5.5",
    job: "For medium/high risk: plans files, tests and risks before any code, for the tech lead to approve.",
    inputs: "Approved story + repo rules + source file list + knowledge",
    outputs: "Structured plan: approach, files, tests per criterion, risks, out of scope, size",
    tools: "None",
    guardrails: ["Plan only, no code", "Approved plan is passed to the build agent", "High risk needs a written approval note"],
    code: "apps/console/src/server/plan-agent.ts",
  },
  {
    id: "orchestrator",
    name: "Orchestrator",
    kind: "deterministic",
    model: "No model: plain code",
    job: "Runs the build: preflight, build agent, independent gates, up to 2 fix attempts, commit, PR, board updates.",
    inputs: "Work item (story or bug) from the console or the GitHub board",
    outputs: "PR (ready or draft + needs-human), run events, cost",
    tools: "git, gh, npm",
    guardrails: ["Never trusts the agent's own report: re-runs every check", "High-risk gate before any tokens", "Budget cap", "Never merges"],
    code: "packages/runner/src/run.ts, gates.ts",
  },
  {
    id: "build",
    name: "Build agent",
    kind: "agent-sdk",
    model: "Claude Sonnet 5.5 via the Claude Agent SDK",
    job: "Implements the story test-first in the client repo, delegating to subagents, and updates the knowledge base.",
    inputs: "Work item + approved plan + the repo's CLAUDE.md, rules, skills, hooks",
    outputs: "Code, tests, KB updates, a structured report",
    tools: "Read, Grep, Glob, Edit, Write, Bash (allow-listed), Skill, Task (subagents)",
    guardrails: ["Hooks block protected paths, secrets, network, new dependencies", "Stop gate runs the checks", "Idle watchdog"],
    code: "packages/runner/src/agent.ts; client repo .claude/",
  },
  {
    id: "kb-mcp",
    name: "Knowledge base MCP server",
    kind: "deterministic",
    model: "No model: a tool server (Model Context Protocol, stdio)",
    job: "Gives any MCP client (developers' Claude Code, the build agent with CDA_KB_MCP=1) the same hybrid search over ABC Co's knowledge.",
    inputs: "search_kb(query, reader, limit), get_doc(id), list_docs()",
    outputs: "Sections with ids to cite; full documents",
    tools: "Read-only: no tool can change the knowledge base",
    guardrails: ["Access control by reader", "Read-only", "Changes to knowledge go through reviewed PRs"],
    code: "packages/kb/src/mcp-server.ts; client repo .mcp.json",
  },
];

/** The build agent's subagents, defined in the client repo (.claude/agents/<id>.md). */
export const SUBAGENTS = ["story-analyst", "planner", "test-engineer", "reviewer", "kb-curator"] as const;
