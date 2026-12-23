/**
 * For each section of the request page: what produces it (a Claude call or plain code), when it runs, and where to change
 * it. Shown as a tooltip next to the section's heading, so "how would we adjust this?" has an answer on screen.
 * Paths: console files are relative to apps/console/src in citizen-dev-agent; runner files to packages/runner/src;
 * "app repo" is abc-marketplace.
 */
export type ChangeGuide = {
  title: string;
  /** "llm": a Claude call in the console; "agent": the Claude Agent SDK build; "code": no model. */
  kind: "llm" | "agent" | "code";
  /** What it does and when it runs. */
  runs: string;
  /** Model and settings, when Claude runs. */
  model?: string;
  /** What you'd change, and the file or setting where you change it. */
  change: Array<[what: string, where: string]>;
  /** How to check the change before shipping it. */
  verify?: string;
};

const EVAL = "Run `npm run eval` in apps/console (cases in src/evals/cases.ts), then try one request on the console.";

export const CHANGE_GUIDE = {
  story: {
    title: "Story agent",
    kind: "llm",
    runs: "When a request is submitted, answered or redrafted. Finds knowledge-base sections, then writes the user story with acceptance criteria, or asks up to 3 questions.",
    model: "STORY_MODEL (Claude Sonnet 5.5), medium effort, structured output",
    change: [
      ["How stories are written (rules, tone, criteria)", "App repo .claude/skills/write-story/SKILL.md: the same skill developers use in Claude Code"],
      ["Output rules (questions vs story, assessment)", "server/story-agent.ts, the system text after the skill"],
      ["Fields of the story", "server/story-schema.ts (zod schema = the structured output)"],
      ["Which knowledge it reads", "App repo kb/ docs; ranking in server/kb-index.ts"],
      ["Model", "STORY_MODEL in the console's Vercel environment"],
    ],
    verify: EVAL,
  },
  critic: {
    title: "Reviewer agent",
    kind: "llm",
    runs: "Right after the story agent: a second, different model scores the draft against a rubric (generator → critic) and lists fixes.",
    model: "CHAT_MODEL (Claude Haiku 5.5), structured output",
    change: [
      ["What it checks", "server/critic-agent.ts (SYSTEM) and the rubric in server/critic-schema.ts (CRITIQUE_RUBRIC)"],
      ["When a story counts as ready", "verdict rules in server/critic-schema.ts"],
      ["Model", "CHAT_MODEL in the console's Vercel environment"],
    ],
    verify: EVAL,
  },
  mockup: {
    title: "Mockup agent",
    kind: "llm",
    runs: "After the story is drafted, or when the requester asks for a redraw: draws the changed screen as sanitised HTML.",
    model: "STORY_MODEL (Claude Sonnet 5.5), low effort, structured output",
    change: [
      ["How the screen is drawn (style, detail)", "server/mockup-agent.ts (SYSTEM)"],
      ["What HTML is allowed", "server/mockup.ts (sanitiser)"],
      ["Model", "STORY_MODEL in the console's Vercel environment"],
    ],
  },
  plan: {
    title: "Plan agent",
    kind: "llm",
    runs: "After the product owner approves a medium or high risk story: writes the technical plan and impact assessment the tech lead approves.",
    model: "STORY_MODEL (Claude Sonnet 5.5), structured output",
    change: [
      ["What the plan covers", "server/plan-agent.ts (SYSTEM)"],
      ["Plan fields (impact, rollback, checklist)", "server/plan-schema.ts"],
      ["Which risk tiers need a plan", "APPROVAL_RULES in lib/workflow.ts"],
      ["Model", "STORY_MODEL in the console's Vercel environment"],
    ],
    verify: EVAL,
  },
  advice: {
    title: "Advice agent",
    kind: "llm",
    runs: "When someone opens the current stage: reads that stage's evidence and says what to check before submitting. Cached until the evidence changes.",
    model: "CHAT_MODEL (Claude Haiku 5.5), structured output",
    change: [
      ["What it advises on", "server/stage-advice-agent.ts (SYSTEM)"],
      ["The question asked at each stage", "FOCUS in server/stage-advice-agent.ts"],
      ["Evidence it gets", "server/stage-evidence.ts"],
      ["Model", "CHAT_MODEL in the console's Vercel environment"],
    ],
  },
  build: {
    title: "Build agent",
    kind: "agent",
    runs: "When a build starts (low-risk approval, plan approval or retry): GitHub Actions runs Claude with the Claude Agent SDK in the app repo. It writes code and tests, the checks run, and it opens a pull request.",
    model: "CDA_MODEL (Claude Sonnet 5.5); effort medium, high for high risk (CDA_EFFORT pins it); stops at CDA_MAX_BUDGET_USD",
    change: [
      ["How it builds a story", "App repo .claude/skills/implement-story/SKILL.md (also fix-bug, write-e2e-test, update-kb)"],
      ["Helpers it can call", "App repo .claude/agents/*.md (planner, reviewer, test-engineer, kb-curator)"],
      ["House rules (coding, testing, security, KB, git)", "App repo .claude/rules/*.md"],
      ["What it may touch", "App repo .claude/settings.json permissions + .claude/hooks/guard.mjs"],
      ["Its task prompt and when to stop", "packages/runner/src/prompt.ts"],
      ["Checks after it finishes", "packages/runner/src/gates.ts"],
      ["Model, effort, budget", "GitHub repo variables CDA_MODEL, CDA_EFFORT, CDA_MAX_BUDGET_USD (.github/workflows/agent.yml)"],
    ],
    verify: "Run one story locally with RUN_MODE=local, or retry a request on DEV; the Runs page shows every tool call.",
  },
  prebuild: {
    title: "Checks before Claude builds",
    kind: "code",
    runs: "No model. Plain code, checked when the page shows and again when the button is pressed.",
    change: [
      ["Add, remove or soften a check", "lib/prebuild.ts (red blocks the build, amber warns)"],
      ["Where it is enforced", "server/prebuild.ts (assertPrebuild), called from approveStory, approvePlan and retryBuild"],
    ],
    verify: "npm test in apps/console (lib/prebuild.test.ts).",
  },
  tech_scorecard: {
    title: "Architect's scorecard",
    kind: "code",
    runs: "No model. Rules applied to the plan agent's impact assessment.",
    change: [["Thresholds and wording", "techScorecard in lib/scorecards.ts"]],
    verify: "npm test in apps/console (lib/scorecards.test.ts).",
  },
  code_scorecard: {
    title: "Code review scorecard",
    kind: "code",
    runs: "No model. Reads the pull request, CI checks and build gates from GitHub and applies fixed rules.",
    change: [
      ["Thresholds (size, tests, scope, sensitive files)", "codeReviewScorecard in lib/scorecards.ts"],
      ["What is read from GitHub", "prFacts in server/github.ts"],
    ],
    verify: "npm test in apps/console (lib/scorecards.test.ts).",
  },
  diff: {
    title: "The change",
    kind: "code",
    runs: "No model. The pull request's files and patches from GitHub.",
    change: [["Which files start closed (OPEN_LIMIT, OPEN_FILES_LIMIT, GENERATED)", "app/requests/[id]/pr-panels.tsx and lib/scorecards.ts"], ["How files are grouped", "fileKind in app/requests/[id]/pr-panels.tsx"]],
  },
} satisfies Record<string, ChangeGuide>;

export type ChangeGuideKey = keyof typeof CHANGE_GUIDE;

/** Which guide describes a stage's main work. */
export const STAGE_GUIDE: Partial<Record<string, ChangeGuideKey>> = {
  intake: "story",
  preview: "mockup",
  story_review: "critic",
  tech_review: "plan",
  build: "build",
  code_review: "code_scorecard",
};
