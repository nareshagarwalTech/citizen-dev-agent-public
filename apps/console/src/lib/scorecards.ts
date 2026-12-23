/**
 * The two technical scorecards: what an architect weighs in tech review, and what a developer checks in code review.
 * Pure functions over data the console already has (the plan, the PR's files and checks, the build's gates), so each
 * line is unit-tested and explainable. Tones: ok (nothing to worry about), warn (look closer), bad (decide on purpose),
 * unknown (no data).
 */
import type { StoredPlan } from "@/server/plan-schema";

export type Tone = "ok" | "warn" | "bad" | "unknown";
export type ScoreItem = { key: string; label: string; tone: Tone; value: string; detail?: string; items?: string[]; link?: string };

type Flag = { changed: boolean; detail: string } | undefined;

function flagItem(key: string, label: string, f: Flag, changedTone: Tone): ScoreItem {
  if (!f) return { key, label, tone: "unknown", value: "Not assessed", detail: "This plan was drafted before this check existed. Ask Claude to redraft the plan to get it." };
  return { key, label, tone: f.changed ? changedTone : "ok", value: f.changed ? "Changes" : "No change", detail: f.detail };
}

const AREA: Record<string, string> = {
  frontend: "frontend",
  backend_api: "API",
  database: "database",
  infrastructure: "infrastructure",
  security_auth: "auth",
  integrations: "integrations",
  background_jobs: "jobs",
  tests_ci: "tests/CI",
  docs_kb: "docs",
};

/** Tech review: what kind of change this is and what could worry an architect. */
export function techScorecard(plan: StoredPlan | null | undefined, criteriaCount: number): ScoreItem[] {
  if (!plan) return [];
  const i = plan.impact;
  const areas = i?.areas.map((a) => AREA[a.area] ?? a.area) ?? [];
  const items: ScoreItem[] = [
    {
      key: "code",
      label: "Code change",
      tone: plan.size === "large" ? "bad" : plan.size === "medium" ? "warn" : "ok",
      value: `${plan.size}, ${plan.changes.length} file${plan.changes.length === 1 ? "" : "s"}${areas.length ? ` in ${areas.join(", ")}` : ""}`,
      items: i?.areas.map((a) => `${AREA[a.area] ?? a.area}: ${a.what}`),
    },
  ];
  if (!i) {
    // An older plan without the impact section: list every check so the architect sees what wasn't assessed.
    items.push(
      ...(
        [
          ["security", "Security / auth"],
          ["personal_data", "Personal data"],
          ["data", "Data / schema"],
          ["infra", "Infrastructure"],
          ["api", "API contract"],
          ["performance", "Performance"],
          ["rollback", "Rollback"],
        ] as const
      ).map(([key, label]) => flagItem(key, label, undefined, "warn")),
    );
  }
  if (i) {
    items.push(
      flagItem("security", "Security / auth", i.security, "bad"),
      flagItem("personal_data", "Personal data", i.personalData, "bad"),
      flagItem("data", "Data / schema", i.data, "warn"),
      flagItem("infra", "Infrastructure", i.infrastructure, "warn"),
      flagItem("api", "API contract", i.apiContract, "warn"),
      flagItem("performance", "Performance", i.performance, "warn"),
      {
        key: "dependencies",
        label: "New dependencies",
        tone: i.dependencies.length ? "warn" : "ok",
        value: i.dependencies.length ? String(i.dependencies.length) : "None",
        items: i.dependencies.length ? i.dependencies : undefined,
      },
      { key: "complexity", label: "Complexity", tone: i.complexity === "high" ? "bad" : i.complexity === "medium" ? "warn" : "ok", value: i.complexity, detail: `${i.complexityReason} Effort: ${i.effort}` },
      {
        key: "rollback",
        label: "Rollback",
        tone: !i.rollbackEase ? "unknown" : i.rollbackEase === "hard" ? "bad" : i.rollbackEase === "moderate" ? "warn" : "ok",
        value: i.rollbackEase ?? "Not rated",
        detail: i.rollback,
      },
    );
  }
  items.push({
    key: "tests",
    label: "Tests planned",
    tone: plan.tests.length >= criteriaCount ? "ok" : "warn",
    value: `${plan.tests.length} for ${criteriaCount} criteria`,
    detail: plan.tests.length >= criteriaCount ? undefined : "Fewer tests than acceptance criteria: check every criterion is covered.",
  });
  return items;
}

export type PrFactsLike = {
  additions: number;
  deletions: number;
  changedFiles: number;
  files: Array<{ path: string; additions: number; deletions: number }>;
  checks: Array<{ name: string; status: string; conclusion: string | null; url: string | null }>;
};
export type Gate = { name: string; passed: boolean; detail: string };

export const TEST_FILE = /(\.test\.|\.spec\.|__tests__\/|(^|\/)e2e\/|(^|\/)tests?\/)/;
/** Files a tool writes (lockfiles, drizzle's snapshots and journal): nobody reviews these line by line. */
export const GENERATED = /(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|drizzle\/meta\/|\.snap$)/;
/** Knowledge-base docs: every change must update them (a build gate), so they are never drift from the plan. */
const KB_DOC = /^kb\//;
const MIGRATION = /^drizzle\/\d{4}_[a-z0-9_]+\.sql$/;
/** Paths a reviewer should read line by line: sign-in, permissions, migrations, infrastructure, config and dependencies. */
export const SENSITIVE: Array<[RegExp, string]> = [
  [/(auth|login|session|middleware|proxy|permission|role)/i, "auth / access"],
  [/(migrat|drizzle\/|\.sql$|schema\.ts$)/i, "database"],
  [/(\.github\/workflows|terraform|\.tf$|vercel\.json|dockerfile)/i, "infrastructure / CI"],
  [/(\.env|next\.config|env\.ts$)/i, "config / secrets"],
  [/(^|\/)package\.json$/, "dependencies"],
];
const FAILED = new Set(["failure", "timed_out", "cancelled", "action_required", "startup_failure"]);
export const SIZE_WARN = 200;
export const SIZE_BAD = 400;
/** More files than this outside the plan is "Decide"; 1 up to this is "Check". */
export const DRIFT_BAD = 3;
/** Share of the build budget past which effort is "Check". */
export const EFFORT_WARN = 0.75;

/** Code review: the parameters a developer checks before passing a pull request to QA. */
export function codeReviewScorecard(input: {
  facts: PrFactsLike | null;
  plan: StoredPlan | null | undefined;
  criteriaCount: number;
  gates: Gate[];
  runs: Array<{ costUsd: number; turns: number }>;
  budgetUsd: number;
  bugs: number;
  /** The pull request's preview deploy: its link (the Vercel log when it failed) and state. */
  preview: { url: string; state: string } | null;
}): ScoreItem[] {
  const { facts, plan } = input;
  const items: ScoreItem[] = [];

  if (!facts) {
    items.push({ key: "github", label: "Pull request", tone: "unknown", value: "Can't read GitHub", detail: "CI, size, tests and files need a GitHub token on the console (AGENT_GH_TOKEN)." });
  } else {
    const failed = facts.checks.filter((c) => c.conclusion && FAILED.has(c.conclusion));
    const running = facts.checks.filter((c) => c.status !== "completed");
    items.push({
      key: "ci",
      label: "CI checks",
      tone: !facts.checks.length ? "unknown" : failed.length ? "bad" : running.length ? "warn" : "ok",
      value: !facts.checks.length ? "None reported" : failed.length ? `${failed.length} of ${facts.checks.length} failed` : running.length ? `${running.length} still running` : `${facts.checks.length} passed`,
      items: (failed.length ? failed : running).map((c) => c.name),
      link: failed[0]?.url ?? undefined,
    });

    const tests = facts.files.filter((f) => TEST_FILE.test(f.path));
    items.push({
      key: "tests",
      label: "Tests",
      tone: tests.length ? "ok" : "bad",
      value: tests.length ? `${tests.length} test file${tests.length === 1 ? "" : "s"}, +${tests.reduce((n, f) => n + f.additions, 0)} lines for ${input.criteriaCount} criteria` : "No test files changed",
      items: tests.map((f) => f.path),
    });

    // Size is what a person reads: generated files (lockfiles, drizzle snapshots) don't count.
    const read = facts.files.filter((f) => !GENERATED.test(f.path));
    const add = read.reduce((n, f) => n + f.additions, 0);
    const del = read.reduce((n, f) => n + f.deletions, 0);
    const generated = facts.files.filter((f) => GENERATED.test(f.path)).reduce((n, f) => n + f.additions + f.deletions, 0);
    const lines = add + del;
    const testLines = read.filter((f) => TEST_FILE.test(f.path)).reduce((n, f) => n + f.additions + f.deletions, 0);
    const docLines = read.filter((f) => KB_DOC.test(f.path)).reduce((n, f) => n + f.additions + f.deletions, 0);
    const codeLines = lines - testLines - docLines;
    items.push({
      key: "size",
      label: "Size of change",
      // Tests and docs are quick to read: the code lines decide the tone.
      tone: codeLines > SIZE_BAD ? "bad" : codeLines > SIZE_WARN ? "warn" : "ok",
      value: `${codeLines} lines of code, ${testLines} of tests, ${docLines} of docs (${read.length} files)`,
      detail: [
        codeLines > SIZE_BAD ? `Over ${SIZE_BAD} changed lines of code: hard to review well in one go.` : "",
        generated ? `Not counted: ${generated} generated lines (lockfile or database snapshot).` : "",
      ]
        .filter(Boolean)
        .join(" ") || undefined,
    });

    if (plan) {
      const planned = new Set(plan.changes.map((c) => c.path));
      // A planned schema change brings its generated migration with it (drizzle-kit names it, so the plan can't).
      const plansSchema = plan.changes.some((c) => /schema\.ts$|^drizzle\//.test(c.path));
      const drift = facts.files
        .filter((f) => !planned.has(f.path) && !TEST_FILE.test(f.path) && !GENERATED.test(f.path) && !KB_DOC.test(f.path) && !(plansSchema && MIGRATION.test(f.path)))
        .map((f) => f.path);
      items.push({
        key: "scope",
        label: "Stayed in plan",
        tone: !drift.length ? "ok" : drift.length > DRIFT_BAD ? "bad" : "warn",
        value: drift.length ? `${drift.length} file${drift.length === 1 ? "" : "s"} not in the plan` : "Yes",
        items: drift,
      });
    } else {
      items.push({ key: "scope", label: "Stayed in plan", tone: "unknown", value: "No approved plan", detail: "Low-risk stories skip tech review, so there is no plan to compare with." });
    }

    const sensitive = facts.files.flatMap((f) => {
      const hit = SENSITIVE.find(([re]) => re.test(f.path));
      return hit ? [`${f.path} (${hit[1]})`] : [];
    });
    items.push({
      key: "sensitive",
      label: "Sensitive files",
      tone: sensitive.length ? "warn" : "ok",
      value: sensitive.length ? `${sensitive.length} touched` : "None",
      items: sensitive,
      detail: sensitive.length ? "Read these line by line." : undefined,
    });
  }

  const failedGates = input.gates.filter((g) => !g.passed);
  // Older GitHub Actions builds didn't send their gates to the console; CI on the PR runs the same checks.
  const ciPassed = !!facts?.checks.length && facts.checks.every((c) => c.status === "completed" && !FAILED.has(c.conclusion ?? ""));
  items.push({
    key: "guardrails",
    label: "Build guardrails",
    tone: !input.gates.length ? (ciPassed ? "ok" : "unknown") : failedGates.length ? "bad" : "ok",
    value: !input.gates.length
      ? ciPassed
        ? "Not sent to the console; CI ran the same checks and passed"
        : "No gate results"
      : failedGates.length
        ? `${failedGates.length} of ${input.gates.length} failed`
        : `${input.gates.length} passed`,
    items: (failedGates.length ? failedGates : input.gates).map((g) => (g.passed ? g.name : `${g.name}: ${g.detail.split("\n").at(-1) ?? ""}`)),
  });

  const p = input.preview;
  const previewFailed = !!p && /error|fail|cancel/i.test(p.state);
  items.push(
    previewFailed
      ? { key: "preview", label: "Preview", tone: "bad", value: "The preview build failed", link: p!.url || undefined, detail: "QA and UAT can't test without it. Open the Vercel log for why." }
      : p?.url && /ready|success/i.test(p.state)
        ? { key: "preview", label: "Preview", tone: "ok", value: "Ready", link: p.url }
        : { key: "preview", label: "Preview", tone: "warn", value: p ? "Still building" : "Not started yet", detail: "QA and UAT test on the preview; Vercel builds one for every pull request." },
  );

  const cost = input.runs.reduce((n, r) => n + r.costUsd, 0);
  const turns = input.runs.reduce((n, r) => n + r.turns, 0);
  items.push({
    key: "effort",
    label: "Build effort",
    tone: cost > input.budgetUsd ? "bad" : cost > input.budgetUsd * EFFORT_WARN ? "warn" : "ok",
    value: `$${cost.toFixed(2)} of $${input.budgetUsd.toFixed(0)} budget, ${turns} turns, ${input.runs.length} run${input.runs.length === 1 ? "" : "s"}`,
  });
  items.push({
    key: "bugs",
    label: "Bug history",
    tone: input.bugs ? "warn" : "ok",
    value: input.bugs ? `${input.bugs} bug${input.bugs === 1 ? "" : "s"} fixed on this PR` : "None reported",
  });
  return items;
}

/** Counts by tone, for a one-line summary above a scorecard. */
export function toneCounts(items: ScoreItem[]): Record<Tone, number> {
  const c: Record<Tone, number> = { ok: 0, warn: 0, bad: 0, unknown: 0 };
  for (const i of items) c[i.tone]++;
  return c;
}
