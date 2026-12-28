// MCP server: exposes the same tools as the chat app so any MCP client (Claude Desktop, Claude Code) can call them.
// Never write to stdout except MCP messages; use console.error for logs.
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { runTool, TOOLS, ToolName } from "../lib/tools/index";

const server = new McpServer({ name: "places-explorer", version: "0.1.0" });
const sessionId = `mcp-${randomUUID()}`;

for (const name of Object.keys(TOOLS) as ToolName[]) {
  const { description, input } = TOOLS[name];
  server.registerTool(
    name,
    { description, inputSchema: input.shape, annotations: { readOnlyHint: name !== "save_feedback" } },
    async (args: Record<string, unknown>) => {
      const out = await runTool(name, args, { source: "mcp", sessionId });
      return { content: [{ type: "text" as const, text: JSON.stringify(out, null, 2) }], isError: Boolean(out.error) };
    }
  );
}

async function main() {
  await server.connect(new StdioServerTransport());
  console.error("places-explorer MCP server running on stdio");
}
main().catch((e) => { console.error(e); process.exit(1); });
