import { SIZE_BAD, SIZE_WARN } from "./scorecards";
import { READY_SCORE, RRF_K } from "./score-working";

/** Every score in the console, from one search result up to the whole system: who decides it and how. */
export type ScoreLevel = { level: string; score: string; by: "Code" | "Model" | "Model, then code"; how: string; href?: string; hrefLabel?: string };

export const SCORE_LEVELS: ScoreLevel[] = [
  { level: "Knowledge search", score: "Search ranking", by: "Code", how: `Each section gets 1 / (${RRF_K} + its position) from the keyword list and from the meaning list, added up. With a Voyage key, a reranking model then sets the final order.`, href: "/kb/lab", hrefLabel: "Search lab" },
  { level: "Model call", score: "Cost and cache share", by: "Code", how: "Cost is tokens × list price, added over new input, cache reads, cache writes and output. Cache share is cache reads ÷ all prompt tokens.", href: "/llm-calls", hrefLabel: "LLM calls" },
  { level: "Request", score: "Size, clarity and verdict", by: "Model", how: "The story agent judges these when it reads the request, and gives a reason. There is no formula." },
  { level: "Story", score: "Four reviewer scores, 1 to 5", by: "Model, then code", how: `A second model scores testable, scoped, grounded and risk. Code then decides: ready means every score is ${READY_SCORE} or more and no issue is blocking.` },
  { level: "Plan", score: "Tech review checks", by: "Model, then code", how: "The plan agent states what the change touches. Fixed rules in code turn each answer into OK, Check or Decide." },
  { level: "Pull request", score: "Code review checks", by: "Code", how: `Fixed rules over GitHub's data and the build's own checks. For example, over ${SIZE_WARN} lines of code is Check and over ${SIZE_BAD} is Decide.` },
  { level: "Stage", score: "Waiting time and first-time pass rate", by: "Code", how: "The median stay over the last 30 days, and the share of requests whose first stay moved forward." },
  { level: "Whole system", score: "Evals", by: "Model, then code", how: "Fixed test cases. Search is scored by recall and by how high the right document ranks; agents by checks in code; the reviewer by whether it catches planted flaws.", href: "/evals", hrefLabel: "Evals" },
];

/** What a reader may look for here and not find, stated plainly. */
export const NOT_RECORDED: Array<{ title: string; body: string }> = [
  { title: "No semantic cache", body: "No agent reuses an earlier answer because a new question is similar. Every call goes to the model. The one saved answer is stage advice, reused only while its evidence is exactly the same." },
  { title: "Build turns", body: "The build agent runs in GitHub Actions and reports its steps, tools, checks and total cost. It does not report each turn's prompt, tokens or cache use." },
  { title: "Ask conversations", body: "They are private to the person who asked, so only their tokens, time and cost appear here." },
  { title: "Claude's private thinking", body: "The API doesn't return it. It is still billed as output, so output tokens can be higher than the visible reply." },
];
