/**
 * How every metric in the console is worked out, in plain words, for the (i) tooltips. Each entry says what the metric
 * is, who or what produces it (a model's judgement or a rule over data the console has), and what each level means.
 * Thresholds come from the code that applies them, so the words can't drift from the rule.
 */
import { CRITIQUE_RUBRIC, type CritiqueArea } from "@/server/critic-schema";
import { DRIFT_BAD, EFFORT_WARN, SENSITIVE, SIZE_BAD, SIZE_WARN } from "./scorecards";
import { PASS_LABEL, STAGE_TARGET_HOURS, duration } from "./stage-metrics";

export type MetricHelp = { title: string; what: string; how: string; scale?: Array<[string, string]> };

/** For places a button can't go (inside a link): the same help as one line for a title attribute. */
export function helpText(h: MetricHelp, why?: string): string {
  return [`${h.title}: ${h.what}`, `How it's worked out: ${h.how}`, ...(h.scale ?? []).map(([l, m]) => `${l} — ${m}`), why ? `For this request: ${why}` : ""]
    .filter(Boolean)
    .join("\n");
}

const STORY_AGENT = "The story agent (Claude Sonnet) judges it when it reads the request with the knowledge-base sections it found. It is a model's judgement, refreshed on every redraft, with a one-sentence reason.";

export const HELP = {
  complexity: {
    title: "Complexity",
    what: "How big the change is to build.",
    how: STORY_AGENT,
    scale: [
      ["Small", "one screen or rule, about a day"],
      ["Medium", "a few files in one module"],
      ["Large", "several screens or modules"],
      ["Too large", "should be split before building"],
    ],
  },
  clarity: {
    title: "Clarity",
    what: "How precisely the request says who needs what, where and why.",
    how: `${STORY_AGENT} A vague request gets questions (with suggested answers) before a story is written.`,
    scale: [
      ["Clear", "the story can be written without guessing"],
      ["A bit vague", "some detail is missing; Claude assumes or asks"],
      ["Vague", "the main ask is unclear; Claude asks first"],
    ],
  },
  verdict: {
    title: "Assessment verdict",
    what: "Whether the request can become one story as it is.",
    how: STORY_AGENT,
    scale: [
      ["Good to go", "fine as one story"],
      ["Needs answers", "Claude asks questions first"],
      ["Split", "it bundles several outcomes or is too large: Claude suggests smaller requests"],
    ],
  },
  risk: {
    title: "Risk tier",
    what: "How much could go wrong if the change is wrong, which decides how many approvals it needs.",
    how: "The story agent proposes the tier and a reason from the rule below; the reviewer agent checks it (its \"Risk fits\" score) and the product owner approves the story with it.",
    scale: [
      ["Low", "display or copy only: no tech review, Claude builds after story approval"],
      ["Medium", "schema or data changes: the tech lead reviews Claude's plan first"],
      ["High", "money, prices, payouts, customer data or sign-in: tech review, and approving the plan needs a note on what was checked"],
    ],
  },
  reviewerScale: {
    title: "Reviewer agent scores",
    what: "A second model (Claude Haiku) that didn't write the story scores it against the definition of ready.",
    how: "It reads the story and the same knowledge-base sections, scores four things 1–5, gives the reasons per score and lists each issue with its fix. Ready means every score is 4 or 5 and nothing is blocking.",
    scale: [
      ["5", "nothing to fix"],
      ["4", "small gaps, fine to approve"],
      ["3", "needs a fix before approving"],
      ["1–2", "major problem (e.g. invented facts, wrong risk tier)"],
    ],
  },
  advice: {
    title: "Claude's advice",
    what: "A recommendation for whoever owns this stage: submit, send back, or get another person to decide.",
    how: "Claude (Haiku) reads only this stage's evidence — the request, story, reviewer scores, concerns, the plan and scorecard, the diff and bugs — plus the stage's numbers, and writes reasons tagged supports / concern / blocker. It is saved with a fingerprint of that evidence and rewritten automatically when the evidence changes (a redraft, a reviewer re-check, a new plan, a new commit, CI finishing, a bug) or the stage changes; Refresh asks again now. Time in stage doesn't trigger a rewrite. A person always decides.",
  },
  timeHere: {
    title: "This request, in this stage",
    what: "How long this request has been (or was) in this stage.",
    how: "From the request's timeline: the time between the event that moved it into this stage and the one that moved it out (or now, if it's still here), compared with the stage's target.",
  },
  waiting: {
    title: "Waiting here now",
    what: "How many requests are in this stage right now, across the board.",
    how: "Counts requests whose current status belongs to this stage. \"Oldest\" is the longest current wait; \"over target\" counts those waiting longer than the stage's target.",
  },
  usually: {
    title: "Usually takes",
    what: "How long a request typically spends in this stage.",
    how: "The median time of every stay in this stage that ended in the last 30 days (discarded requests excluded). The median ignores a few very slow or very fast ones.",
  },
  passRate: {
    title: "Passed first time",
    what: "How often work arriving at this stage is good enough on its first visit.",
    how: "Of the requests whose first stay here ended in the last 30 days, the share that moved forward instead of being sent back, stopped or rejected.",
  },
} satisfies Record<string, MetricHelp>;

/** A reviewer score's help: what it measures (the rubric) and the scale. */
export function reviewerHelp(area: CritiqueArea): MetricHelp {
  return { title: CRITIQUE_RUBRIC[area].label, what: CRITIQUE_RUBRIC[area].measures + ".", how: HELP.reviewerScale.how, scale: HELP.reviewerScale.scale };
}

/** The stage-number tiles' help, with the stage's own target and pass label. */
export function kpiHelp(kind: "timeHere" | "waiting" | "usually" | "passRate", stage: string): MetricHelp {
  const h = HELP[kind];
  const target = STAGE_TARGET_HOURS[stage];
  const extra = kind === "passRate" && PASS_LABEL[stage] ? { title: PASS_LABEL[stage] } : {};
  return { ...h, ...extra, how: `${h.how}${target && (kind === "timeHere" || kind === "waiting") ? ` Target here: ${duration(target)}.` : ""}` };
}

const PLAN = "From Claude's technical plan (the planner reads the approved story and the code before writing it).";
const FLAG = (what: string, bad: "Decide" | "Check") => `${PLAN} The plan says whether the change touches ${what}, with a sentence of detail. Yes = ${bad}; no = OK; a plan older than this check = No data.`;

/** How each scorecard tile is scored, keyed by stage and the tile's key. Thresholds come from the rules in scorecards.ts. */
export const SCORE_HOW: Record<string, string> = {
  "tech_review:code": `${PLAN} Claude sizes the change small / medium / large from the files it lists. Large = Decide, medium = Check, small = OK.`,
  "tech_review:security": FLAG("sign-in, roles or permissions", "Decide"),
  "tech_review:personal_data": FLAG("customers' personal data", "Decide"),
  "tech_review:data": FLAG("the database schema or stored data", "Check"),
  "tech_review:infra": FLAG("infrastructure (hosting, env vars, cron, services)", "Check"),
  "tech_review:api": FLAG("an API other code calls", "Check"),
  "tech_review:performance": FLAG("anything that could make pages or jobs slower", "Check"),
  "tech_review:dependencies": `${PLAN} Any new package the plan adds = Check; none = OK.`,
  "tech_review:complexity": `${PLAN} Claude rates the technical complexity low / medium / high with a reason and an effort estimate. High = Decide, medium = Check.`,
  "tech_review:rollback": `${PLAN} How hard it is to undo once live: easy = OK, moderate = Check, hard = Decide.`,
  "tech_review:tests": "Counts the tests the plan lists against the story's acceptance criteria. Fewer tests than criteria = Check.",
  "code_review:github": "The console reads the pull request from GitHub. Without a GitHub token it can't, so these checks show No data.",
  "code_review:ci": "From GitHub's checks on the pull request's latest commit. Any failed, timed-out or cancelled check = Decide; still running = Check; all passed = OK.",
  "code_review:tests": "From the pull request's changed files: counts files that look like tests (.test., .spec., __tests__/, tests/, e2e/). None = Decide.",
  "code_review:size": `Added plus deleted lines of code in the pull request. Tests, kb/ docs and generated files are left out of the total that decides. Over ${SIZE_WARN} = Check, over ${SIZE_BAD} = Decide (hard to review well in one go).`,
  "code_review:scope": `Compares the pull request's files with the files in the approved plan, ignoring tests, kb/ docs, generated files (lock files, migration metadata, snapshots) and the migration a planned schema change brings. 1–${DRIFT_BAD} extra files = Check, more = Decide. No plan (low risk) = No data.`,
  "code_review:sensitive": `Matches changed file paths against the sensitive areas: ${SENSITIVE.map(([, l]) => l).join(", ")}. Any match = Check.`,
  "code_review:guardrails": "The build's own gates (type-check, lint, tests, KB check, and the rest), recorded by Claude's build run. Any failed = Decide. None recorded: OK if every CI check passed (CI runs the same checks), otherwise No data.",
  "code_review:preview": "Whether Vercel has a preview deployment for the pull request. Ready = OK, not yet = Check, a failed preview build = Decide, because QA and UAT test on it.",
  "code_review:effort": `Adds the cost and turns of every Claude build run on this request. Over ${Math.round(EFFORT_WARN * 100)}% of the budget = Check, over the budget = Decide.`,
  "code_review:bugs": "Counts bugs reported in QA or UAT that Claude fixed on this pull request. Any = Check.",
};

/** A scorecard tile's help. */
export function scoreHelp(stage: string, key: string, label: string): MetricHelp | null {
  const how = SCORE_HOW[`${stage}:${key}`];
  if (!how) return null;
  return {
    title: label,
    what: stage === "tech_review" ? "One of the architect's checks on Claude's plan." : "One of the checks on the pull request before it goes to QA.",
    how,
    scale: [
      ["OK", "nothing to do"],
      ["Check", "look closer before you submit"],
      ["Decide", "a deliberate yes or no from you, in your note"],
      ["No data", "the console couldn't assess it"],
    ],
  };
}
