import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("the MCP server offers exactly four tools over stdio and reports tool errors cleanly", async () => {
  const client = new Client({ name: "test", version: "0" });
  // No keys are passed, so nothing leaves the machine.
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx", "mcp/server.ts"], stderr: "ignore" }));
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ["geocode_place", "recommend_places", "save_feedback", "search_my_notes"]);
    const res = await client.callTool({ name: "geocode_place", arguments: { text: "Indiranagar" } });
    assert.equal(res.isError, true);
    assert.match(JSON.stringify(res.content), /GOOGLE_MAPS_API_KEY/);
  } finally {
    await client.close();
  }
});
