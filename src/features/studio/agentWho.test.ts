import { describe, expect, it } from "vitest";
import type { AgentConfigOption, AgentTask } from "@/bindings";
import { AGENT_NAME, DEFAULT_ENGINE_SETTINGS, engineSettings } from "@/platform/engineSettings";
import { conversationNames, modelOf, runsOn } from "./agentWho";
import { partyRows, type ConversationFacts, type Hand } from "./party";

const models: AgentConfigOption = {
  id: "model",
  name: "Model",
  category: "model",
  description: null,
  current: "opus",
  via: "option",
  values: [
    { value: "opus", name: "Opus 5.5", description: null },
    { value: "haiku", name: "Haiku 5", description: null },
  ],
} as unknown as AgentConfigOption;

const task = (id: string, createdMs: number, more: Partial<AgentTask> = {}) =>
  ({ id, provider: "claude", status: "ready", createdMs, config: [models], model: null, ...more }) as AgentTask;

describe("who the editor's agent is in a game", () => {
  it("goes by one name, a stand-in, until the project's settings say another", () => {
    expect(AGENT_NAME).toBe("Frost");
    expect(DEFAULT_ENGINE_SETTINGS.agentName).toBe(AGENT_NAME);
    expect(engineSettings({}).agentName).toBe(AGENT_NAME);
    expect(engineSettings({ agentName: "  Mira " }).agentName).toBe("Mira");
    // Nothing the engine would refuse for a hand, or a command line would read as an option.
    for (const raw of ["", "   ", "--mode", 7, null])
      expect(engineSettings({ agentName: raw }).agentName).toBe(AGENT_NAME);
    expect(engineSettings({ agentName: "Mi\nra" }).agentName).toBe("Mi ra");
    expect([...engineSettings({ agentName: "x".repeat(90) }).agentName]).toHaveLength(60);
  });

  it("tells two conversations at work apart by a number, in the order they started", () => {
    const tasks = [task("b", 20), task("a", 10), task("c", 30, { status: "archived" })];
    expect(Object.fromEntries(conversationNames(tasks, "Frost"))).toEqual({ a: "Frost", b: "Frost 2", c: "Frost" });
    expect(Object.fromEntries(conversationNames([task("b", 20)], "Frost"))).toEqual({ b: "Frost" });
  });

  it("says the model by the agent's own name for it, or that it was not said, never a guess", () => {
    expect(modelOf(task("a", 1))).toBe("Opus 5.5");
    expect(modelOf(task("a", 1, { config: [{ ...models, current: "haiku" }] }))).toBe("Haiku 5");
    expect(modelOf(task("a", 1, { config: [], model: "gpt-5" }))).toBe("gpt-5");
    expect(modelOf(task("a", 1, { config: [] }))).toBeNull();
    expect(runsOn("Claude Code", "Opus 5.5")).toBe("Claude Code · Opus 5.5");
    expect(runsOn("Codex", null)).toBe("Codex · model not said");
  });

  it("names a conversation's hand in Party by its conversation, what runs underneath beside it", () => {
    const facts = (id: string, name: string, runs: string): ConversationFacts => ({
      task: task(id, 1),
      name,
      runs,
      runsShort: runs.endsWith("model not said") ? runs.split(" · ")[0] : runs,
      asked: null,
      sentMs: null,
      doneMs: null,
    });
    const hands: Hand[] = [
      { hand: 1, who: "Frost", kind: "agent", tag: "t1" },
      // Each joined by the name the editor gave its conversation (frost mcp --who).
      { hand: 2, who: "Frost 2", kind: "agent", tag: "t2" },
      // An agent that joined by itself keeps its own name, and nothing is said for it.
      { hand: 3, who: "claude-code", kind: "agent", tag: null },
    ];
    const rows = partyRows(
      hands,
      [facts("t1", "Frost", "Claude Code · Opus 5.5"), facts("t2", "Frost 2", "Codex · model not said")],
      null,
      0,
    );
    // The narrow column leaves out a model that was not said; the row's title and the card say it.
    expect(rows.map((r) => r.runsShort)).toEqual(["Claude Code · Opus 5.5", "Codex", null]);
    expect(rows.map((r) => [r.who, r.runs])).toEqual([
      ["Frost", "Claude Code · Opus 5.5"],
      ["Frost 2", "Codex · model not said"],
      ["claude-code", null],
    ]);
  });
});
