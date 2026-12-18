import { describe, expect, it } from "vitest";
import { agentName } from "./party";

describe("Party names an agent, never its session's id", () => {
  it("keeps a name and says an id as an agent", () => {
    expect(agentName("Codex")).toBe("Codex");
    expect(agentName("Claude Code")).toBe("Claude Code");
    expect(agentName("019b0f3e-7c1a-7d22-9a51-2f0c4e1b9d77")).toBe("An agent");
    expect(agentName("sess_4f9c2a7b1e3d")).toBe("An agent");
    expect(agentName("")).toBe("An agent");
    expect(agentName(null)).toBe("An agent");
  });
});

describe("a hand's row in Party", () => {
  it("keeps the name a hand joined with, and names an id's hand, or one by its harness's name, by its conversation", async () => {
    const { partyRows } = await import("./party");
    const hand = (who: string, tag: string | null) =>
      ({ hand: 1, who, kind: "agent", connected: true, tag, last: null, wrote: [] }) as never;
    const talk = {
      task: { id: "t1", status: "running" },
      name: "Codex",
      asked: null,
      sentMs: null,
      doneMs: null,
    } as never;
    expect(partyRows([hand("Ana", "t1")], [talk], null, 0)[0]!.who).toBe("Ana");
    // A hand that joined by its harness's own name (no name reached the engine): its conversation's.
    const named = { ...(talk as object), harness: "Claude" } as never;
    expect(partyRows([hand("Claude", "t1")], [named], null, 0)[0]!.who).toBe("Codex");
    expect(partyRows([hand("Ana", null)], [talk], null, 0).find((r) => r.hand === 1)!.who).toBe("Ana");
    expect(partyRows([hand("019b0f3e-7c1a-7d22-9a51-2f0c4e1b9d77", "t1")], [talk], null, 0)[0]!.who).toBe("Codex");
    expect(partyRows([hand("019b0f3e-7c1a-7d22-9a51-2f0c4e1b9d77", null)], [], null, 0)[0]!.who).toBe("An agent");
  });
});
