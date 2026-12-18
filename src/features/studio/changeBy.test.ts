import { describe, expect, it } from "vitest";
import type { AgentEntry } from "@/bindings";
import { changeBy, editOf, ownWords } from "./changeBy";
import type { HandWrite } from "./hands";
import type { Hand } from "./party";

const you: Hand = { hand: 1, who: "You", kind: "person", connected: true, tag: null };
const claude: Hand = { hand: 2, who: "Claude", kind: "agent", connected: true, tag: "t1" };
const codex: Hand = { hand: 3, who: "Codex", kind: "agent", connected: true, tag: "t2" };
const hands = [you, claude, codex];
const FULL = "/games/ballast/ball.luau";
const edit = (title: string, path: string, endedMs: number, status = "completed"): AgentEntry =>
  ({
    type: "tool",
    id: `${title}:${endedMs}`,
    title,
    kind: "edit",
    status,
    locations: [],
    output: null,
    diffs: [{ path, added: 2, removed: 1 }],
    endedMs,
  }) as AgentEntry;
const reload = (hand: number, n: number): HandWrite => ({
  hand,
  n,
  what: "script.reload",
  name: "ball.luau",
  step: n,
  line: null,
});

describe("whose a change on trial is", () => {
  it("is the agent whose conversation edited the file on disk, though the editor's hand loaded it again", () => {
    // What the engine lists after an agent's disk edit (r185): the reload is the person's connection's.
    const entries = new Map([["t1", [edit("It bounces at the edge", FULL, 10)]]]);
    expect(changeBy("ball.luau", FULL, hands, [reload(1, 3)], entries)).toEqual({
      who: "Claude",
      tone: "blu",
      title: "It bounces at the edge",
    });
  });
  it("is the agent whose own hand loaded it again, with no title when no conversation says one", () => {
    expect(changeBy("ball.luau", FULL, hands, [reload(1, 3), reload(3, 4)], new Map())).toEqual({
      who: "Codex",
      tone: "ag2",
      title: null,
    });
  });
  it("never gives one agent's title to another's change", () => {
    const entries = new Map([["t1", [edit("It bounces at the edge", FULL, 10)]]]);
    expect(changeBy("ball.luau", FULL, hands, [reload(3, 4)], entries)?.title).toBeNull();
  });
  it("is nobody's when neither names an agent: another file's edit, an edit not finished, a conversation of no hand", () => {
    expect(
      changeBy("ball.luau", FULL, hands, [reload(1, 3)], new Map([["t1", [edit("x", "/other.luau", 1)]]])),
    ).toBeNull();
    expect(changeBy("ball.luau", FULL, hands, null, new Map([["t1", [edit("x", FULL, 1, "running")]]]))).toBeNull();
    expect(changeBy("ball.luau", FULL, hands, null, new Map([["t9", [edit("x", FULL, 1)]]]))).toBeNull();
  });
  it("takes the newest finished edit of the file across the conversations", () => {
    const entries = new Map([
      ["t1", [edit("first", FULL, 10), edit("third", FULL, 30)]],
      ["t2", [edit("second", FULL, 20)]],
    ]);
    expect(editOf(FULL, entries)).toMatchObject({ task: "t1", title: "third" });
  });
  it("keeps a title only when it is the agent's own words", () => {
    expect(ownWords("It bounces at the edge", "ball.luau")).toBe("It bounces at the edge");
    expect(ownWords("Edit ball.luau", "ball.luau")).toBeNull();
    expect(ownWords("Edit /games/ballast/scripts/b.luau", "scripts/ball.luau")).toBeNull();
    expect(ownWords("  ", "ball.luau")).toBeNull();
    expect(ownWords("x".repeat(61), "ball.luau")).toBeNull();
  });
});
