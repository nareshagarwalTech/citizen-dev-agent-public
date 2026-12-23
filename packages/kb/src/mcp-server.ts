/**
 * ABC Co knowledge base as an MCP server (stdio). Gives any MCP client (developers' Claude Code, the build agent, the
 * console) the same tools: search_kb (hybrid BM25 + embeddings, access-controlled), get_doc and list_docs.
 *
 *   npx tsx packages/kb/src/mcp-server.ts --kb ../abc-marketplace/kb
 *
 * Read-only by design: no tool can change the knowledge base (changes go through PRs, reviewed like code).
 */
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { buildChunks, parseKbFiles, readKbDir } from "./index.js";
import { MemoryIndex } from "./memory-search.js";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const kbDir = path.resolve(arg("--kb") ?? "kb");
  const files = readKbDir(kbDir);
  const docs = parseKbFiles(files);
  const index = new MemoryIndex(buildChunks(files));
  const apiKey = process.env.VOYAGE_API_KEY;
  const semantic = await index.embedAll(apiKey).catch(() => false);
  // stdout is the MCP channel: logs go to stderr.
  console.error(`abc-kb: ${docs.length} docs, ${index.chunks.length} sections, ${semantic ? "hybrid" : "keyword-only"} search`);

  const server = new McpServer({ name: "abc-kb", version: "1.0.0" });

  server.registerTool(
    "search_kb",
    {
      title: "Search ABC Co's knowledge base",
      description:
        "Hybrid search (keyword + embeddings, fused) over ABC Co's business rules, features, standards and support docs. " +
        "Use before writing or changing code to find the rules that apply. Returns sections with ids you can cite.",
      inputSchema: {
        query: z.string().min(2).max(500).describe("What you need to know, in plain words"),
        reader: z.enum(["internal", "customer"]).default("internal").describe("customer = only customer-facing docs"),
        limit: z.number().int().min(1).max(10).default(5),
      },
    },
    async ({ query, reader, limit }) => {
      const hits = await index.search(query, { reader, limit, apiKey });
      const text = hits.length
        ? hits.map((h) => `### ${h.title}${h.heading ? ` › ${h.heading}` : ""}\nid: ${h.id} · ${h.path}\n\n${h.content}`).join("\n\n---\n\n")
        : "No matching sections.";
      return { content: [{ type: "text", text }] };
    },
  );

  server.registerTool(
    "get_doc",
    {
      title: "Read one knowledge base document",
      description: "Full Markdown of a document by id (the part before # in a search result id), e.g. domain.trade-in-quotes.",
      inputSchema: { id: z.string().min(2).max(120) },
    },
    async ({ id }) => {
      const doc = docs.find((d) => d.id === id);
      return {
        content: [{ type: "text", text: doc ? `# ${doc.title}\n(${doc.path}, audience: ${doc.audience}, updated ${doc.updated})\n\n${doc.body}` : `No document with id ${id}.` }],
        isError: !doc,
      };
    },
  );

  server.registerTool(
    "list_docs",
    { title: "List knowledge base documents", description: "Every document id, title, audience and module.", inputSchema: {} },
    async () => ({
      content: [{ type: "text", text: docs.map((d) => `${d.id} · ${d.title} · ${d.audience} · ${d.module}`).join("\n") }],
    }),
  );

  await server.connect(new StdioServerTransport());
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
