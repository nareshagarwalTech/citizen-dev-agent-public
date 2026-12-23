import fs from "node:fs";
import path from "node:path";
import type { KbFile } from "@cda/kb";
import { readKbDir } from "@cda/kb";
import { getEnv } from "@/lib/env";

/**
 * Files from the client app repo (its kb/ and .claude/skills). On a laptop they come from the local checkout;
 * when deployed (no checkout) they come from GitHub at APP_REPO_BRANCH, using the console's token.
 */

function localAvailable(): boolean {
  return fs.existsSync(path.join(getEnv().appRepoDir, "kb"));
}

async function githubRaw(repoPath: string): Promise<string> {
  const env = getEnv();
  if (!env.AGENT_GH_TOKEN) throw new Error("AGENT_GH_TOKEN is needed to read the app repo from GitHub.");
  const res = await fetch(
    `https://api.github.com/repos/${env.GITHUB_REPO}/contents/${repoPath.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(env.APP_REPO_BRANCH)}`,
    {
      headers: {
        Authorization: `Bearer ${env.AGENT_GH_TOKEN}`,
        Accept: "application/vnd.github.raw+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "citizen-dev-agent-console",
      },
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    },
  );
  if (!res.ok) throw new Error(`GitHub read ${repoPath} failed: ${res.status}`);
  return res.text();
}

async function githubTree(): Promise<string[]> {
  const env = getEnv();
  const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/git/trees/${encodeURIComponent(env.APP_REPO_BRANCH)}?recursive=1`, {
    headers: {
      Authorization: `Bearer ${env.AGENT_GH_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "citizen-dev-agent-console",
    },
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`GitHub tree read failed: ${res.status}`);
  const tree = (await res.json()) as { tree: Array<{ path: string; type: string }> };
  return tree.tree.filter((t) => t.type === "blob").map((t) => t.path);
}

/** Every Markdown file under kb/, with paths like "kb/domain/x.md". */
export async function readKbFiles(): Promise<KbFile[]> {
  if (localAvailable()) return readKbDir(getEnv().kbDir);
  const paths = (await githubTree()).filter((p) => p.startsWith("kb/") && p.endsWith(".md"));
  return Promise.all(paths.map(async (p) => ({ path: p, text: await githubRaw(p) })));
}

const SOURCE_DIRS = ["src/", "e2e/", "scripts/"];

/** Source file paths in the app repo (src/, e2e/, scripts/), so the plan names real files. */
export async function listAppSourceFiles(): Promise<string[]> {
  if (localAvailable()) {
    const root = getEnv().appRepoDir;
    const out: string[] = [];
    const walk = (rel: string) => {
      for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
        const child = `${rel}${entry.name}`;
        if (entry.isDirectory()) walk(`${child}/`);
        else out.push(child);
      }
    };
    for (const dir of SOURCE_DIRS) if (fs.existsSync(path.join(root, dir))) walk(dir);
    return out.sort();
  }
  return (await githubTree()).filter((p) => SOURCE_DIRS.some((d) => p.startsWith(d))).sort();
}

const fileCache = new Map<string, { text: string; at: number }>();

/** One file from the app repo (cached 5 minutes when read from GitHub). */
export async function readAppFile(repoPath: string): Promise<string> {
  if (localAvailable()) return fs.readFileSync(path.join(getEnv().appRepoDir, repoPath), "utf8");
  const hit = fileCache.get(repoPath);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.text;
  const text = await githubRaw(repoPath);
  fileCache.set(repoPath, { text, at: Date.now() });
  return text;
}
