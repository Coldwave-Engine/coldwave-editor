import { describe, expect, it } from "vitest";
import type { AgentEntry, AgentEvent, AgentTask } from "@/bindings";
import { applyEvent } from "./gameAgents";

const task = (status: string) => ({ id: "codex-1", status }) as unknown as AgentTask;

describe("the landing's games' conversations", () => {
  it("follow a live game's events: its task as it changes, its entries, a task removed", () => {
    let state = { tasks: new Map([["codex-1", task("needsInput")]]), entries: new Map<string, AgentEntry[]>() };
    state = applyEvent(state, { type: "task", task: task("ready") } as unknown as AgentEvent);
    expect(state.tasks.get("codex-1")?.status).toBe("ready");
    const ask = { type: "permission", id: 1, title: "Edit slime.luau", options: [], chosen: null };
    state = applyEvent(state, {
      type: "entry",
      task: "codex-1",
      subagent: null,
      index: 0,
      entry: ask,
    } as unknown as AgentEvent);
    expect(state.entries.get("codex-1")).toEqual([ask]);
    // A subagent's entries are its own conversation's.
    const before = state;
    state = applyEvent(state, {
      type: "entry",
      task: "codex-1",
      subagent: "s",
      index: 1,
      entry: ask,
    } as unknown as AgentEvent);
    expect(state).toBe(before);
    state = applyEvent(state, { type: "removed", id: "codex-1" } as unknown as AgentEvent);
    expect(state.tasks.size).toBe(0);
  });
});
