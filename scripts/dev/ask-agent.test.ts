// @vitest-environment node
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("./ask-agent.mjs", import.meta.url));

describe("the ask stub", () => {
  it("asks one question and one command over ACP, and ends its turn saying what it was told", async () => {
    const agent = spawn(process.execPath, [SCRIPT], { stdio: ["pipe", "pipe", "inherit"] });
    const lines = createInterface({ input: agent.stdout! });
    const seen: Record<string, unknown>[] = [];
    // Every line the stub writes, in order; a read takes the next one, waiting if none came yet.
    const queue: Record<string, unknown>[] = [];
    const readers: ((m: Record<string, unknown>) => void)[] = [];
    lines.on("line", (l) => {
      const m = JSON.parse(l) as Record<string, unknown>;
      const reader = readers.shift();
      if (reader) reader(m);
      else queue.push(m);
    });
    const next = () =>
      new Promise<Record<string, unknown>>((resolve) => {
        const m = queue.shift();
        if (m) resolve(m);
        else readers.push(resolve);
      });
    const send = (m: object) => agent.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);

    send({ id: 1, method: "initialize", params: { protocolVersion: 2 } });
    expect((await next()).result).toMatchObject({ protocolVersion: 1 });
    send({ id: 2, method: "session/new", params: { cwd: "/tmp", mcpServers: [] } });
    const sessionId = ((await next()).result as { sessionId: string }).sessionId;
    send({ id: 3, method: "session/prompt", params: { sessionId, prompt: [{ type: "text", text: "go" }] } });

    // The question: an AskUserQuestion permission carrying it in the tool call's _meta.
    const question = await next();
    expect(question.method).toBe("session/request_permission");
    expect(question.params).toMatchObject({
      toolCall: { title: "AskUserQuestion", _meta: { questions: [{ header: "Weight", multiSelect: false }] } },
    });
    send({ id: question.id, result: { outcome: { outcome: "selected", optionId: "submit" } } });
    // The command: an execute permission whose command is its structured input.
    const command = await next();
    expect(command.params).toMatchObject({
      toolCall: { kind: "execute", rawInput: { command: "python3 ../kit/bot.py --rooms 3" } },
    });
    send({ id: command.id, result: { outcome: { outcome: "selected", optionId: "reject" } } });
    seen.push(await next(), await next());
    expect(JSON.stringify(seen[0])).toContain("Nothing was run.");
    expect(seen[1]).toMatchObject({ id: 3, result: { stopReason: "end_turn" } });
    agent.kill();
  });
});
