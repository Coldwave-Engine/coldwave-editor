import { beforeEach, describe, expect, it } from "vitest";
import { noteAgentTask, useAgentTurns } from "@/workbench/agentTurns";

beforeEach(() => useAgentTurns.setState({ working: new Set(), ended: 0 }));

describe("what the app knows of agents at work", () => {
  it("counts a turn as ended once, when a working task stops", () => {
    noteAgentTask("a", true);
    noteAgentTask("a", true);
    expect(useAgentTurns.getState()).toMatchObject({ ended: 0 });
    expect([...useAgentTurns.getState().working]).toEqual(["a"]);
    noteAgentTask("a", false);
    noteAgentTask("a", false);
    expect(useAgentTurns.getState().ended).toBe(1);
    expect(useAgentTurns.getState().working.size).toBe(0);
  });

  it("does not call a task that was never working an ended turn", () => {
    noteAgentTask("idle", false);
    expect(useAgentTurns.getState().ended).toBe(0);
  });
});
