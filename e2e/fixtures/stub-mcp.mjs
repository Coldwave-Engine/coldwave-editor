// A stand-in MCP server for the editor's tests: it speaks MCP over its standard streams, one JSON
// message a line, and offers two tools. It reaches nothing: no network, no other program.
import { createInterface } from "node:readline";

const tools = [
  { name: "make_sheet", description: "A sprite sheet from words, rendered on this computer" },
  { name: "make_lods", description: "Levels of detail for a model" },
];
const lines = createInterface({ input: process.stdin });
const say = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
lines.on("line", (line) => {
  let asked;
  try {
    asked = JSON.parse(line);
  } catch {
    return;
  }
  if (asked.id === undefined) return;
  if (asked.method === "initialize")
    say({ id: asked.id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "stub-mcp", version: "1" } } });
  else if (asked.method === "tools/list") say({ id: asked.id, result: { tools } });
  else say({ id: asked.id, error: { code: -32601, message: `no method ${asked.method}` } });
});
