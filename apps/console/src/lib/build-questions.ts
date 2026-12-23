import type { PrebuildCheck } from "./prebuild";

/**
 * Claude's questions about a build, for the "Claude has questions" step: from what the build reported when it stopped
 * to ask, or from the pre-build checks before any build runs. Each question gets its own answer box; answering starts
 * the build again.
 */
export type BuildQuestions = { intro: string; questions: string[] };

const HEADER = /^Claude (?:stopped \([^)]*\)|has questions[^\n]*)\.?\s*/i;

/** Splits the stop text into the explanation and the questions to answer. */
export function parseBuildQuestions(text: string | null | undefined): BuildQuestions {
  const body = (text ?? "").replace(HEADER, "").trim();
  if (!body) return { intro: "", questions: ["What should Claude do? (It stopped without saying why.)"] };

  // The runner's format: "<why>\n\nQuestions:\n1. …\n2. …" (packages/runner/src/run.ts, withQuestions).
  const block = body.match(/\n?Questions:\s*\n([\s\S]*)$/);
  if (block) {
    const questions = block[1]
      .split("\n")
      .map((l) => l.match(/^\s*\d+[.)]\s+(.*\S)/)?.[1])
      .filter((q): q is string => !!q);
    if (questions.length) return { intro: body.slice(0, block.index).trim(), questions };
  }

  // Older builds wrote one paragraph: its sentences that ask something, or else the whole text as one question.
  const main = body.split(/\n- /)[0];
  const asks = main.match(/[^.?!\n]*(?:\?|\bplease confirm\b[^.?!\n]*[.!]?|\bconfirm (?:the|whether|which)\b[^.?!\n]*[.!]?)/gi)?.map((q) => q.trim()) ?? [];
  if (asks.length) return { intro: main.trim(), questions: [...new Set(asks)].slice(0, 5) };
  return { intro: "", questions: [main.trim()] };
}

/** Questions to settle before the first build, from the amber pre-build checks that Claude would otherwise stop on. */
export function prebuildQuestions(checks: PrebuildCheck[]): string[] {
  const out: string[] = [];
  for (const c of checks) {
    if (c.tone !== "warn") continue;
    if (c.key === "open_points") out.push(`${c.detail.replace(/ Claude will probably stop to ask\..*$/, "")} What is the decision?`);
    if (c.key === "dates") out.push(`${c.detail.replace(/ Claude will stop to ask which year\.$/, "")} Which year is it for, or does it repeat every year?`);
  }
  return out;
}

/** The note that moves a request to "Claude has questions", in the format parseBuildQuestions reads. */
export function questionsNote(intro: string, questions: string[]): string {
  return `Claude has questions before it builds.\n\n${intro.trim()}\n\nQuestions:\n${questions.map((q, i) => `${i + 1}. ${q}`).join("\n")}`.replace(/\n{3,}/g, "\n\n");
}
