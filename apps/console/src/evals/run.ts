/**
 * npm run eval [-- --only story|chat]
 * Runs the story-agent and chatbot evals against a fresh in-memory database indexed from the client's kb/,
 * prints a table and writes the results to $CDA_DATA_DIR/evals/<timestamp>.json. The console's Evals page can also
 * run them (saved to the database, so the deployed console shows them).
 */
import fs from "node:fs";
import path from "node:path";
import { createPgliteDb } from "@/db/client";
import { getEnv } from "@/lib/env";
import { reindexKb } from "@/server/kb-index";
import { runAgentCases, type EvalResult } from "./agents";

export type { EvalResult };

export type EvalReport = {
  at: string;
  models: { story: string; chat: string };
  totals: { cases: number; passed: number; costUsd: number };
  results: EvalResult[];
};

async function main() {
  const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
  const env = getEnv();
  const db = await createPgliteDb("memory://");
  const indexed = await reindexKb(db, env.VOYAGE_API_KEY);
  console.log(`KB indexed: ${indexed.docs} docs, ${indexed.chunks} sections\n`);

  const results = await runAgentCases(db, only as "story" | "chat" | null);
  for (const r of results) {
    const failed = r.checks.filter((c) => !c.pass).map((c) => c.name);
    console.log(
      `${r.pass ? "PASS" : "FAIL"}  ${r.suite.padEnd(5)} ${r.id.padEnd(26)} $${r.costUsd.toFixed(4)}  ${r.ms}ms${failed.length ? `  ✗ ${failed.join("; ")}` : ""}${r.error ? `  ERROR ${r.error}` : ""}`,
    );
  }

  const report: EvalReport = {
    at: new Date().toISOString(),
    models: { story: env.STORY_MODEL, chat: env.CHAT_MODEL },
    totals: {
      cases: results.length,
      passed: results.filter((r) => r.pass).length,
      costUsd: results.reduce((s, r) => s + r.costUsd, 0),
    },
    results,
  };
  const dir = path.join(env.CDA_DATA_DIR, "evals");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${report.at.replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify(report, null, 2));
  console.log(`\n${report.totals.passed}/${report.totals.cases} passed · $${report.totals.costUsd.toFixed(3)} · ${file}`);
  process.exit(report.totals.passed === report.totals.cases ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
