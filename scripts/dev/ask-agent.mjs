#!/usr/bin/env node
/**
 * A stand-in agent for looking at the conversation's asks in the real app, with no model behind
 * it: on each message it asks one question and asks to run one command, as a real agent's turn
 * would (agents frame 3), then ends its turn saying what it was told. It never runs the command.
 *
 * For development only: it ships in no build. To use it, add a custom agent in the editor
 * (Settings › Agents, "Add agent") whose command is:
 *
 *   node <this checkout>/scripts/dev/ask-agent.mjs
 *
 * then start a conversation with it in a game and send any message.
 *
 * It speaks ACP v1 over stdio, one JSON-RPC message per line: initialize, session/new, and
 * session/prompt, during which it sends the two session/request_permission requests below.
 */
import { createInterface } from "node:readline";

const QUESTION = {
  question: "At density 0.6 it crosses one tile in 24 steps. Should it feel that heavy?",
  header: "Weight",
  multiSelect: false,
  options: [{ label: "Heavy, as it is" }, { label: "Lighter, 0.3" }, { label: "Show me both" }],
};
const COMMAND = "python3 ../kit/bot.py --rooms 3";

let nextId = 1;
const waiting = new Map();
let sessions = 0;

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const answer = (id, result) => send({ id, result });
const fail = (id, code, message) => send({ id, error: { code, message } });

/** A request of ours to the editor; resolves with its answer. */
function ask(method, params) {
  const id = `stub-${nextId++}`;
  send({ id, method, params });
  return new Promise((resolve) => waiting.set(id, resolve));
}

const say = (sessionId, text) =>
  send({
    method: "session/update",
    params: { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } },
  });

async function turn(id, sessionId) {
  // The question, as an AskUserQuestion permission carrying it.
  const asked = await ask("session/request_permission", {
    sessionId,
    toolCall: { toolCallId: `q${nextId}`, title: "AskUserQuestion", _meta: { questions: [QUESTION] } },
    options: [
      { optionId: "submit", name: "Submit", kind: "allow_once" },
      { optionId: "skip", name: "Skip", kind: "reject_once" },
    ],
  });
  // The command, as an execute permission with its command in the structured input.
  const run = await ask("session/request_permission", {
    sessionId,
    toolCall: { toolCallId: `c${nextId}`, title: COMMAND, kind: "execute", rawInput: { command: COMMAND } },
    options: [
      { optionId: "reject", name: "Reject", kind: "reject_once" },
      { optionId: "always", name: "Always allow", kind: "allow_always" },
      { optionId: "once", name: "Allow once", kind: "allow_once" },
    ],
  });
  const picked = (reply) => reply?.outcome?.optionId ?? reply?.outcome?.outcome ?? "nothing";
  say(sessionId, `Asked about the weight: ${picked(asked)}. Asked to run ${COMMAND}: ${picked(run)}. Nothing was run.`);
  answer(id, { stopReason: "end_turn" });
}

createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = message;
  if (method === undefined) {
    // An answer to one of our requests.
    waiting.get(id)?.(message.result);
    waiting.delete(id);
    return;
  }
  switch (method) {
    case "initialize":
      return answer(id, {
        protocolVersion: 1,
        agentCapabilities: { loadSession: false, promptCapabilities: {} },
        agentInfo: { name: "ask-stub", title: "Ask stub", version: "0.1.0" },
        authMethods: [],
      });
    case "session/new":
      return answer(id, { sessionId: `stub-session-${++sessions}` });
    case "session/prompt":
      return void turn(id, params.sessionId);
    case "session/cancel":
      return;
    default:
      if (id !== undefined) fail(id, -32601, `ask-stub does not answer ${method}`);
  }
});
