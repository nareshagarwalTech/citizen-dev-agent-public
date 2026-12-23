import type { Gate } from "./gates.js";
import type { AgentReport, WorkItem } from "./schemas.js";

export function renderPrTitle(item: WorkItem): string {
  return `${item.type === "bug" ? "fix" : "feat"}(${item.key}): ${item.title}`.slice(0, 120);
}

export function renderPrBody(
  item: WorkItem,
  report: AgentReport | null,
  gates: Gate[],
  meta: { costUsd: number; turns: number; model: string; files: string[]; attempts: number; agentMs?: number; gatesMs?: number },
): string {
  const passed = gates.every((g) => g.passed);
  const lines: string[] = [];

  lines.push(`## Story`, "", `**${item.key}**: ${item.title} (${item.type}, risk: ${item.riskTier})`, "");
  // GitHub Issues as the tracker: merging the PR closes the story issue.
  const issue = item.key.match(/^GH-(\d+)$/)?.[1];
  if (issue) lines.push(item.type === "bug" ? `Fixes #${issue}` : `Closes #${issue}`, "");
  if (!passed) {
    lines.push(
      "> [!WARNING]",
      "> The agent could not get every check green. This draft PR is handed to a person with the diagnosis below.",
      "",
    );
  }

  lines.push("## What changed", "", report?.summary ?? "_The agent did not return a report._", "");
  if (report?.rootCause) lines.push(`**Root cause:** ${report.rootCause}`, "");

  if (report?.acceptanceCriteria.length) {
    lines.push("## Acceptance criteria → tests", "", "| Criterion | Status | Tests |", "| --- | --- | --- |");
    for (const ac of report.acceptanceCriteria) {
      lines.push(`| ${ac.id}: ${escapeCell(ac.text)} | ${ac.status === "met" ? "✅" : "❌"} | ${ac.tests.map((t) => `\`${escapeCell(t)}\``).join("<br>") || "-"} |`);
    }
    lines.push("");
  }

  lines.push("## Independent checks (orchestrator)", "", "| Check | Result | Detail |", "| --- | --- | --- |");
  for (const gate of gates) {
    lines.push(`| ${gate.name} | ${gate.passed ? "✅" : "❌"} | ${escapeCell(firstLine(gate.detail))} |`);
  }
  lines.push("");

  lines.push("## Knowledge base", "");
  const kb = meta.files.filter((f) => f.startsWith("kb/"));
  lines.push(kb.length ? kb.map((f) => `- \`${f}\``).join("\n") : "- No KB changes.", "");

  if (report?.concerns.length) {
    lines.push("## Concerns raised by the agent", "", ...report.concerns.map((c) => `- ${c}`), "");
  }

  lines.push(
    "## Run",
    "",
    `- Model: \`${meta.model}\` · turns: ${meta.turns} · attempts: ${meta.attempts} · cost: $${meta.costUsd.toFixed(2)}${meta.agentMs !== undefined ? ` · Claude working: ${minutes(meta.agentMs)} · checks: ${minutes(meta.gatesMs ?? 0)}` : ""}`,
    `- Files changed: ${meta.files.length}`,
    "- The agent cannot merge. A person reviews and merges this PR.",
    "",
    "🤖 Opened by the Citizen Development Agent",
  );
  return lines.join("\n");
}

const escapeCell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
const firstLine = (s: string) => s.split("\n").filter(Boolean).slice(-1)[0] ?? "";

function minutes(ms: number): string {
  return ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${(ms / 60_000).toFixed(1)} min`;
}
