// Smoke test: start the KB MCP server over stdio, list its tools and call search_kb and get_doc.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({
  command: "npx",
  args: ["tsx", "packages/kb/src/mcp-server.ts", "--kb", "../abc-marketplace/kb"],
});
const client = new Client({ name: "smoke", version: "1.0.0" });
await client.connect(transport);
const tools = await client.listTools();
console.log("tools:", tools.tools.map((t) => t.name).join(", "));
const res = await client.callTool({ name: "search_kb", arguments: { query: "how long is a quote valid", reader: "customer", limit: 2 } });
console.log(String((res.content as Array<{ text: string }>)[0].text).slice(0, 300));
const doc = await client.callTool({ name: "get_doc", arguments: { id: "domain.payouts" } });
console.log(String((doc.content as Array<{ text: string }>)[0].text).slice(0, 120));
await client.close();
