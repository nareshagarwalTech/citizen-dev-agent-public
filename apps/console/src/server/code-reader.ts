import "server-only";
import index from "@/generated/code-index.json";
import type { AskSource } from "@/db/schema";
import type { CodeFile, CodeIndex, CodeSymbol } from "../../scripts/code-index";
import { readAppFile } from "./app-repo";

/**
 * The platform's real source code for Ask. Console, runner and kb-package code comes from the code index built at
 * build time (scripts/code-index.ts), so it is exactly what is deployed. Client-repo files (abc-marketplace/...) are
 * read live from GitHub, limited to the agent's configuration and app source, never secrets.
 */

const CODE = index as CodeIndex;
const BY_PATH = new Map(CODE.files.map((f) => [f.path, f]));
export const PLATFORM_REPO_URL = "https://github.com/nareshagarwalTech/citizen-dev-agent-public/blob/main";
export const CODE_EXCERPT_MAX = 6_000;
const APP_PREFIX = "abc-marketplace/";
const APP_ALLOWED = [/^CLAUDE\.md$/, /^AGENTS\.md$/, /^package\.json$/, /^\.claude\/(?!settings\.local)/, /^\.github\/workflows\//, /^(src|scripts|e2e|kb)\//];

export const codeFiles = (): CodeFile[] => CODE.files;
export const codeFile = (p: string): CodeFile | undefined => BY_PATH.get(normalise(p));

function normalise(p: string): string {
  return p.trim().replace(/^\.?\//, "").replace(/:\d+$/, "");
}

export function appPathAllowed(p: string): boolean {
  const rel = p.slice(APP_PREFIX.length);
  return !/(^|\/)\.env/.test(rel) && !rel.includes("..") && APP_ALLOWED.some((r) => r.test(rel));
}

/** Where a symbol is defined: in the given file first, else anywhere in the code. */
export function findSymbol(name: string, inPath?: string): { file: CodeFile; symbol: CodeSymbol } | undefined {
  const own = inPath ? codeFile(inPath) : undefined;
  const hit = own?.symbols.find((s) => s.name === name);
  if (own && hit) return { file: own, symbol: hit };
  for (const f of CODE.files) {
    const s = f.symbols.find((x) => x.name === name && x.exported);
    if (s) return { file: f, symbol: s };
  }
  for (const f of CODE.files) {
    const s = f.symbols.find((x) => x.name === name);
    if (s) return { file: f, symbol: s };
  }
  return undefined;
}

const words = (s: string) =>
  s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2);

/** Symbols whose name, file path or doc comment match the query, best first. */
export function searchCode(query: string, limit = 8): Array<{ file: CodeFile; symbol: CodeSymbol; score: number }> {
  const q = [...new Set(words(query))];
  if (!q.length) return [];
  const out: Array<{ file: CodeFile; symbol: CodeSymbol; score: number }> = [];
  for (const file of CODE.files) {
    const pathWords = words(file.path);
    for (const symbol of file.symbols) {
      const nameWords = words(symbol.name);
      const docWords = words(symbol.doc ?? "");
      let score = 0;
      for (const t of q) {
        if (symbol.name.toLowerCase() === t) score += 8;
        if (nameWords.some((w) => w.startsWith(t))) score += 4;
        if (pathWords.includes(t)) score += 2;
        if (docWords.includes(t)) score += 1;
      }
      if (score > 0) out.push({ file, symbol, score: score + (symbol.exported ? 0.5 : 0) });
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}

function numbered(text: string, from: number, to: number): string {
  return text
    .split("\n")
    .slice(from - 1, to)
    .map((l, i) => `${from + i}  ${l}`)
    .join("\n");
}

export function codeSource(path: string, line?: number): AskSource {
  return { kind: "code", id: `${path}${line ? `:${line}` : ""}`, label: `${path}${line ? `:${line}` : ""}`, href: `${PLATFORM_REPO_URL}/${path}${line ? `#L${line}` : ""}` };
}

export type ReadCodeInput = { path?: string; symbol?: string; query?: string };

/** What Ask's read_code tool returns: a symbol's source, a file outline, a client-repo file, or search hits. */
export async function readCode(input: ReadCodeInput): Promise<{ result: unknown; sources: AskSource[]; note: string }> {
  const p = input.path ? normalise(input.path) : undefined;

  if (p?.startsWith(APP_PREFIX)) {
    if (!appPathAllowed(p)) return { result: { error: "Only the agent configuration (.claude/, CLAUDE.md, workflows) and app source can be read." }, sources: [], note: "client file refused" };
    const text = await readAppFile(p.slice(APP_PREFIX.length)).catch(() => null);
    if (text === null) return { result: { error: `${p} not found in the client repo` }, sources: [], note: "client file not found" };
    return { result: { path: p, source: "client repo on GitHub, live", text: text.slice(0, CODE_EXCERPT_MAX), truncated: text.length > CODE_EXCERPT_MAX }, sources: [], note: `read ${p}` };
  }

  if (input.symbol) {
    const hit = findSymbol(input.symbol, p);
    if (!hit) return { result: { error: `No function, type or constant named ${input.symbol}`, similar: searchCode(input.symbol, 5).map((h) => `${h.file.path}:${h.symbol.line} ${h.symbol.name}`) }, sources: [], note: `${input.symbol} not found` };
    const { file, symbol } = hit;
    const code = numbered(file.text, symbol.line, symbol.endLine);
    return {
      result: { path: file.path, symbol: symbol.name, kind: symbol.kind, lines: `${symbol.line}-${symbol.endLine}`, doc: symbol.doc, code: code.slice(0, CODE_EXCERPT_MAX), truncated: code.length > CODE_EXCERPT_MAX },
      sources: [codeSource(file.path, symbol.line)],
      note: `read ${symbol.name}() in ${file.path}`,
    };
  }

  if (p) {
    const file = codeFile(p) ?? CODE.files.find((f) => f.path.endsWith(`/${p}`));
    if (!file) return { result: { error: `${p} is not in the platform code`, files: CODE.files.filter((f) => f.path.includes(p.split("/").pop() ?? p)).map((f) => f.path).slice(0, 10) }, sources: [], note: `${p} not found` };
    return {
      result: { path: file.path, lines: file.lines, about: file.header, symbols: file.symbols.map((s) => ({ name: s.name, kind: s.kind, line: s.line, exported: s.exported, signature: s.signature, doc: s.doc?.slice(0, 200) })) },
      sources: [codeSource(file.path)],
      note: `outline of ${file.path}`,
    };
  }

  const hits = searchCode(input.query ?? "");
  return {
    result: hits.length
      ? hits.map((h) => ({ path: h.file.path, symbol: h.symbol.name, kind: h.symbol.kind, line: h.symbol.line, signature: h.symbol.signature, doc: h.symbol.doc?.slice(0, 200) }))
      : { found: 0, hint: "Try a function name, a file name, or one word such as gates, hooks, prompt, dispatch." },
    sources: [],
    note: `${hits.length} code match${hits.length === 1 ? "" : "es"}`,
  };
}

/** The names a reference line claims, e.g. "path · a() / b() → c()" → path + [a, b, c]. */
export function parseCodeRef(ref: string): { path: string; line?: number; names: string[] } {
  const m = ref.match(/^([\w@./[\]-]+?)(?::(\d+))?(?=\s|$|:|\s·)/);
  const path = m?.[1] ?? ref.split(" ")[0];
  const line = m?.[2] ? Number(m[2]) : undefined;
  const names = new Set<string>();
  for (const c of ref.matchAll(/(?<![\w.$/-])([A-Za-z_]\w*)\(/g)) names.add(c[1]);
  // Bare names right after "·" (components, constants): "pr-panels.tsx · DiffView, CiFailures".
  const after = ref.split(" · ")[1]?.split(":")[0];
  if (after)
    for (const part of after.split(/[,/→+;]/)) {
      const bare = part.trim().replace(/\(\)$/, "");
      if (/^[A-Za-z_]\w*$/.test(bare) && /[A-Z]/.test(bare)) names.add(bare);
    }
  return { path, line, names: [...names] };
}

/** A reference line checked against the code: does the file exist, and where is each function it names? */
export function verifyCodeRef(ref: string): { ref: string; path: string; exists: boolean; found: string[]; missing: string[] } {
  const { path, names } = parseCodeRef(ref);
  if (path.startsWith(APP_PREFIX)) return { ref, path, exists: true, found: [], missing: [] };
  const isFile = !!codeFile(path) || CODE.files.some((f) => f.path.startsWith(`${path}/`));
  const found: string[] = [];
  const missing: string[] = [];
  for (const n of names) {
    const hit = findSymbol(n, path);
    if (hit) found.push(`${n}() → ${hit.file.path}:${hit.symbol.line}`);
    else missing.push(n);
  }
  return { ref, path, exists: isFile, found, missing };
}
