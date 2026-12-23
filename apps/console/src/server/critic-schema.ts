import { z } from "zod";

export const CRITIQUE_AREAS = ["testable", "scoped", "grounded", "risk"] as const;
export type CritiqueArea = (typeof CRITIQUE_AREAS)[number];

/** What each score measures: the reviewer's rubric, also shown to people next to the score. */
export const CRITIQUE_RUBRIC: Record<CritiqueArea, { label: string; measures: string }> = {
  testable: { label: "Testable", measures: "Every acceptance criterion is a concrete Given/When/Then a tester can check, with specific values" },
  scoped: { label: "Scoped", measures: "One small, clear change; out of scope is stated; no hidden second feature" },
  grounded: { label: "Grounded", measures: "Every rule, number and name comes from the knowledge base; nothing invented or contradicting it" },
  risk: { label: "Risk fits", measures: "The risk tier and its reason fit the change (money, prices, customer data or sign-in = high; schema = medium+)" },
};

const why = (area: CritiqueArea) =>
  z.string().describe(`The factors behind the ${area} score in one or two plain sentences: what earned points, what lost them. Name the parts of the story.`);

const issueSchema = z.object({
  area: z.enum(CRITIQUE_AREAS).describe("Which score this issue lowers"),
  where: z.string().describe("The part of the story it is about, e.g. 'Criterion 2', 'Risk tier', 'Test notes', 'Out of scope', 'KB references'"),
  problem: z.string().describe("What is wrong, in one plain sentence a non-engineer understands"),
  fix: z
    .string()
    .describe("The exact change that fixes it, written as an instruction, with the new wording where possible, e.g. 'Change to: Then the card shows the alt text \"Grade A: like new\"'"),
  blocking: z.boolean().describe("true if this alone stops the story being ready"),
});
export type CritiqueIssue = z.infer<typeof issueSchema>;

/** The reviewer agent's assessment of a drafted story against ABC Co's definition of ready. */
export const critiqueSchema = z.object({
  verdict: z.enum(["ready", "needs_work"]).describe("ready only if every score is 4 or 5 and there is no blocking issue"),
  scores: z.object({
    testable: z.number().int().min(1).max(5).describe(CRITIQUE_RUBRIC.testable.measures),
    scoped: z.number().int().min(1).max(5).describe(CRITIQUE_RUBRIC.scoped.measures),
    grounded: z.number().int().min(1).max(5).describe(CRITIQUE_RUBRIC.grounded.measures),
    risk: z.number().int().min(1).max(5).describe(CRITIQUE_RUBRIC.risk.measures),
  }),
  why: z.object({ testable: why("testable"), scoped: why("scoped"), grounded: why("grounded"), risk: why("risk") }),
  issues: z.array(issueSchema).describe("Specific problems to fix, most important first, each with its fix. Empty if none."),
});

/** Reviews saved before scores carried reasons kept issues as plain sentences and have no `why`. */
export type Critique = Omit<z.infer<typeof critiqueSchema>, "why" | "issues"> & {
  why?: z.infer<typeof critiqueSchema>["why"];
  issues: Array<CritiqueIssue | string>;
  model: string;
  costUsd: number;
};

/** Best guess of which score an old plain-sentence issue belongs to. */
function guessArea(text: string): CritiqueArea {
  const t = text.toLowerCase();
  if (/^grounded|knowledge|\bkb\b|invent|source of truth/.test(t)) return "grounded";
  if (/risk tier|risk reason|riskreason|^risk/.test(t)) return "risk";
  if (/scope|second feature|split/.test(t)) return "scoped";
  return "testable";
}

/** Issues in one shape, old reviews included (their area is guessed and they carry no fix). */
export function critiqueIssues(c: Pick<Critique, "issues">): Array<CritiqueIssue & { legacy?: boolean }> {
  return c.issues.map((i) => (typeof i === "string" ? { area: guessArea(i), where: "", problem: i, fix: "", blocking: false, legacy: true } : i));
}

/** One line per issue, for prompts and eval tables. */
export const issueText = (i: CritiqueIssue | string) => (typeof i === "string" ? i : `${i.where ? `${i.where}: ` : ""}${i.problem}${i.fix ? ` Fix: ${i.fix}` : ""}`);

/** Why the verdict is what it is, in words: which scores fall short of the bar and how many blocking issues there are. */
export function verdictReason(c: Critique): string {
  const low = CRITIQUE_AREAS.filter((a) => c.scores[a] < 4).map((a) => `${CRITIQUE_RUBRIC[a].label} ${c.scores[a]}/5`);
  const blocking = critiqueIssues(c).filter((i) => i.blocking).length;
  if (c.verdict === "ready") return "Every score is 4 or 5 and nothing is blocking.";
  const parts = [low.length ? `${low.join(", ")} ${low.length === 1 ? "is" : "are"} below 4` : "", blocking ? `${blocking} blocking issue${blocking === 1 ? "" : "s"}` : ""].filter(Boolean);
  return `${parts.join(" and ") || "The reviewer flagged it"}. Ready needs every score at 4 or 5 and nothing blocking.`;
}
