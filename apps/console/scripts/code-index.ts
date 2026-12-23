/**
 * Builds src/generated/code-index.json from the platform's own TypeScript source (console, runner, kb package), so
 * Ask can read real code: every file's top-level functions, classes, types and constants with line numbers, doc
 * comments and source. Runs before dev, build, typecheck and test (package.json pre-scripts), so the index always
 * matches the code that is deployed. Uses the TypeScript parser, not regexes.
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

export type CodeSymbol = { name: string; kind: string; line: number; endLine: number; exported: boolean; signature: string; doc?: string };
export type CodeFile = { path: string; lines: number; header?: string; symbols: CodeSymbol[]; text: string };
export type CodeIndex = { generatedAt: string; files: CodeFile[] };

const REPO = path.resolve(__dirname, "../../..");
const ROOTS = ["apps/console/src", "packages/runner/src", "packages/kb/src"];
const SKIP = /(\.test\.tsx?$|\.d\.ts$|\/generated\/|\/test\/)/;

function walk(rel: string, out: string[]) {
  for (const e of fs.readdirSync(path.join(REPO, rel), { withFileTypes: true })) {
    const child = `${rel}/${e.name}`;
    if (e.isDirectory()) walk(child, out);
    else if (/\.tsx?$/.test(e.name) && !SKIP.test(child)) out.push(child);
  }
}

function docOf(node: ts.Node, sf: ts.SourceFile): string | undefined {
  const ranges = ts.getLeadingCommentRanges(sf.text, node.getFullStart()) ?? [];
  const jsdoc = ranges.filter((r) => sf.text.slice(r.pos, r.pos + 3) === "/**").pop();
  if (!jsdoc) return undefined;
  return sf.text
    .slice(jsdoc.pos + 3, jsdoc.end - 2)
    .split("\n")
    .map((l) => l.replace(/^\s*\* ?/, "").trim())
    .filter(Boolean)
    .join(" ")
    .slice(0, 600);
}

function firstLine(text: string): string {
  const sig = text.split("{")[0].split("\n").slice(0, 3).join(" ").replace(/\s+/g, " ").trim();
  return sig.length > 240 ? `${sig.slice(0, 237)}...` : sig;
}

function symbolsOf(sf: ts.SourceFile): CodeSymbol[] {
  const out: CodeSymbol[] = [];
  const line = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  const isExported = (n: ts.Node) => !!(ts.canHaveModifiers(n) && ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
  const add = (name: string, kind: string, node: ts.Node, sigNode: ts.Node = node) =>
    out.push({ name, kind, line: line(node.getStart(sf)), endLine: line(node.getEnd()), exported: isExported(node), signature: firstLine(sigNode.getText(sf)), doc: docOf(node, sf) });

  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name) add(st.name.text, "function", st);
    else if (ts.isClassDeclaration(st) && st.name) add(st.name.text, "class", st);
    else if (ts.isInterfaceDeclaration(st)) add(st.name.text, "interface", st);
    else if (ts.isTypeAliasDeclaration(st)) add(st.name.text, "type", st);
    else if (ts.isEnumDeclaration(st)) add(st.name.text, "enum", st);
    else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) continue;
        const init = d.initializer;
        const kind = init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) ? "function" : "const";
        add(d.name.text, kind, st);
      }
    }
  }
  return out;
}

function headerOf(sf: ts.SourceFile): string | undefined {
  const first = sf.statements.find((s) => !ts.isImportDeclaration(s));
  return first ? docOf(first, sf) : undefined;
}

export function buildCodeIndex(): CodeIndex {
  const paths: string[] = [];
  for (const r of ROOTS) walk(r, paths);
  const files = paths.sort().map((p): CodeFile => {
    const text = fs.readFileSync(path.join(REPO, p), "utf8");
    const sf = ts.createSourceFile(p, text, ts.ScriptTarget.Latest, true, p.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    return { path: p, lines: text.split("\n").length, header: headerOf(sf), symbols: symbolsOf(sf), text };
  });
  return { generatedAt: new Date().toISOString(), files };
}

export const OUT = path.join(REPO, "apps/console/src/generated/code-index.json");

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const index = buildCodeIndex();
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(index));
  const symbols = index.files.reduce((n, f) => n + f.symbols.length, 0);
  console.log(`code index: ${index.files.length} files, ${symbols} symbols → ${path.relative(REPO, OUT)}`);
}
