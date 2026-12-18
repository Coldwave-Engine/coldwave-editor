import { describe, expect, it } from "vitest";
import type { AgentStatus, AgentTask } from "@/bindings";
import { lastOf, partyRows, proofOf, type ConversationFacts, type Hand } from "./party";

const hand = (n: number, who: string, kind: "person" | "agent", more: Partial<Hand> = {}): Hand => ({
  hand: n,
  who,
  kind,
  connected: true,
  ...more,
});
const talk = (id: string, name: string, status: AgentStatus, sentMs: number | null = 0): ConversationFacts => ({
  task: { id, status } as AgentTask,
  name,
  asked: `Asked of ${id}`,
  sentMs,
  doneMs: null,
});

describe("Party's rows", () => {
  it("puts the person first, then what waits for the person, then the rest in the frame's order", () => {
    const rows = partyRows(
      [hand(0, "You", "person"), hand(1, "Claude", "agent"), hand(2, "Codex", "agent")],
      [
        talk("a", "Claude", "running"),
        talk("b", "Codex", "needsInput"),
        talk("c", "Gemini", "ready"),
        talk("d", "Aider", "failed"),
      ],
      "in the game",
      60_000,
    );
    expect(rows.map((r) => [r.who, r.state])).toEqual([
      ["You", "here"],
      ["Codex", "needsYou"],
      ["Claude", "working"],
      ["Gemini", "done"],
      ["Aider", "failed"],
    ]);
    // The person's second line says where they are; an agent's, what it was asked.
    expect(rows[0]!.asked).toBe("in the game");
    expect(rows[2]).toMatchObject({ asked: "Asked of a", minutes: 1, task: "a" });
  });

  it("joins a hand to a conversation by its tag, else by a name only one of each has", () => {
    const two = partyRows(
      [hand(1, "Claude", "agent"), hand(2, "Claude", "agent", { tag: "b" })],
      [talk("a", "Claude", "running"), talk("b", "Claude", "needsInput")],
      null,
      0,
    );
    // The tagged one is joined; the other Claude is not guessed at, and its conversation has a row of its own.
    expect(two.map((r) => [r.key, r.task, r.state])).toEqual([
      ["hand:2", "b", "needsYou"],
      ["task:a", "a", "working"],
      ["hand:1", null, "idle"],
    ]);
  });

  it("says a hand that left has stopped, and lists no archived conversation", () => {
    const rows = partyRows(
      [hand(3, "Claude", "agent", { connected: false })],
      [talk("z", "Codex", "archived")],
      null,
      0,
    );
    expect(rows.map((r) => [r.who, r.state])).toEqual([["Claude", "stopped"]]);
  });

  it("says what a hand last did in the engine's words: the field it wrote, else the file it changed", () => {
    const wrote = { entity: "hero", component: "Transform", field: "x", step: 384 };
    const changed = { what: "script", name: "ball.luau", line: 14, step: 200, n: 1 };
    expect(lastOf(hand(1, "Claude", "agent", { last_write: wrote, last_change: changed }))).toBe(
      "hero.Transform.x at step 384",
    );
    expect(lastOf(hand(1, "Claude", "agent", { last_change: changed }))).toBe("ball.luau:14 at step 200");
    expect(lastOf(hand(1, "Claude", "agent"))).toBeNull();
  });
});

describe("the proof", () => {
  const change = { what: "script", name: "ball.luau", step: 200, n: 2 };
  it("is seen only when the engine ran the game after the change", () => {
    expect(proofOf({ last_change: change, last_run: { to_step: 600, matches_replay: true, n: 3 } })).toEqual({
      kind: "seen",
      matches: true,
      toStep: 600,
    });
    expect(proofOf({ last_change: change, last_run: { to_step: 600, matches_replay: false, n: 3 } })).toEqual({
      kind: "seen",
      matches: false,
      toStep: 600,
    });
    expect(proofOf({ last_change: change, last_run: { to_step: 600, matches_replay: null, n: 3 } })).toEqual({
      kind: "seen",
      matches: null,
      toStep: 600,
    });
    expect(proofOf({ last_change: change, last_run: { to_step: 600, matches_replay: true, n: 2 } })).toEqual({
      kind: "notRun",
    });
    expect(proofOf({ last_change: change, last_run: null })).toEqual({ kind: "notRun" });
  });

  it("says nothing with nothing changed, or from an engine that does not count runs", () => {
    expect(proofOf({ last_change: null, last_run: null })).toBeNull();
    expect(proofOf({ last_change: change })).toBeNull();
  });
});
