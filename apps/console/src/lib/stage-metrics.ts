/**
 * Decision numbers for each board stage, worked out from the request timeline (every stage move is an event).
 * Pure functions only, so they are unit-tested without a database.
 *
 * For each stage it answers the three questions an owner decides on:
 * - Is anything stuck here? Waiting now, the oldest wait, and whether that is over the stage's target.
 * - How long does this stage usually take? The median time a request spends here (last 30 days).
 * - Is the work arriving good enough? How often a request passes this stage the first time, without being sent back
 *   (for example a pull request that passes code review without a bug, or a preview that looks right first time).
 */
import { BOARD_COLUMNS, type RequestStatus } from "./workflow";

/** How long a request may wait at a stage before the board flags it, in hours. A client changes this table, not the code. */
export const STAGE_TARGET_HOURS: Record<string, number> = {
  preview: 24,
  story_review: 24,
  tech_review: 24,
  build: 4,
  code_review: 24,
  qa: 48,
  uat: 48,
  merge: 24,
};

/** What "passed first time" means at each stage. Stages without a label have no pass rate (nothing can send work back). */
export const PASS_LABEL: Record<string, string> = {
  preview: "Looked right first time",
  story_review: "Approved first time",
  tech_review: "Plan approved first time",
  build: "PR opened without help",
  code_review: "Passed review first time",
  qa: "Passed QA without a bug",
  uat: "Accepted first time",
};

export type StageMove = { requestId: string; at: Date; toStatus: RequestStatus };
export type StageRequest = { id: string; status: RequestStatus; createdAt: Date };

export type StageKpi = {
  waiting: number;
  /** Hours the longest-waiting request has been in this stage, or null when nothing waits. */
  oldestHours: number | null;
  targetHours: number | null;
  overTarget: number;
  /** Median hours a request spent here, over stays that ended in the window. */
  medianHours: number | null;
  passLabel: string | null;
  /** Share of requests whose first stay here went forward, 0–1, or null with no finished first stays. */
  passRate: number | null;
  passSample: number;
};

type Stay = { requestId: string; stage: string; from: Date; to: Date | null; outcome: "forward" | "back" | "stopped" | "discarded" | null; first: boolean };

const ORDER = BOARD_COLUMNS.map((c) => c.id);
const stageId = (s: RequestStatus) => BOARD_COLUMNS.find((c) => c.statuses.includes(s))?.id ?? null;

function outcome(from: string, to: RequestStatus): Stay["outcome"] {
  if (to === "discarded") return "discarded";
  const next = stageId(to);
  if (next === null || next === "attention") return "stopped"; // rejected, escalated, failed
  return ORDER.indexOf(next) > ORDER.indexOf(from) ? "forward" : "back";
}

/** Splits each request's timeline into stays: which stage, from when to when, and where it went next. */
export function stays(requests: StageRequest[], moves: StageMove[]): Stay[] {
  const byRequest = new Map<string, StageMove[]>();
  for (const m of moves) byRequest.set(m.requestId, [...(byRequest.get(m.requestId) ?? []), m]);
  const out: Stay[] = [];
  for (const r of requests) {
    const timeline = (byRequest.get(r.id) ?? []).toSorted((a, b) => a.at.getTime() - b.at.getTime());
    const seen = new Set<string>();
    // Every request starts in drafting; a request with no moves is still in its first stage.
    let stage: string | null = timeline.length ? "intake" : stageId(r.status);
    let since = r.createdAt;
    for (const m of timeline) {
      const next = stageId(m.toStatus);
      if (next === stage) continue;
      if (stage) {
        out.push({ requestId: r.id, stage, from: since, to: m.at, outcome: outcome(stage, m.toStatus), first: !seen.has(stage) });
        seen.add(stage);
      }
      stage = next;
      since = m.at;
    }
    if (stage && stage === stageId(r.status)) out.push({ requestId: r.id, stage, from: since, to: null, outcome: null, first: !seen.has(stage) });
  }
  return out;
}

const hours = (from: Date, to: Date) => Math.max(0, (to.getTime() - from.getTime()) / 3_600_000);

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = xs.toSorted((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** The decision numbers for every board stage. `now` is passed in so results don't depend on the clock. */
export function stageKpis(requests: StageRequest[], moves: StageMove[], now: Date, windowDays = 30): Record<string, StageKpi> {
  const all = stays(requests, moves);
  const since = now.getTime() - windowDays * 86_400_000;
  const result: Record<string, StageKpi> = {};
  for (const id of ORDER) {
    const here = all.filter((s) => s.stage === id);
    const open = here.filter((s) => s.to === null);
    const ages = open.map((s) => hours(s.from, now));
    const target = STAGE_TARGET_HOURS[id] ?? null;
    const done = here.filter((s) => s.to && s.to.getTime() >= since && s.outcome !== "discarded");
    const firsts = done.filter((s) => s.first);
    const label = PASS_LABEL[id] ?? null;
    result[id] = {
      waiting: open.length,
      oldestHours: ages.length ? Math.max(...ages) : null,
      targetHours: target,
      overTarget: target === null ? 0 : ages.filter((h) => h > target).length,
      medianHours: median(done.map((s) => hours(s.from, s.to!))),
      passLabel: label,
      passRate: label && firsts.length ? firsts.filter((s) => s.outcome === "forward").length / firsts.length : null,
      passSample: label ? firsts.length : 0,
    };
  }
  return result;
}

/** Hours in plain words: "under 1h", "5h", "3d". */
export function duration(h: number): string {
  if (h < 1) return "under 1h";
  return h < 48 ? `${Math.round(h)}h` : `${Math.round(h / 24)}d`;
}
