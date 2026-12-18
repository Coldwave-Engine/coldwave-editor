import { describe, expect, it } from "vitest";
import type { AgentEntry, AgentToolStatus } from "@/bindings";
import { conversationRows, foldTurnRows, splitRowsAt, workingTurn, type ConversationRow } from "./conversationRows";

const user = (text: string, sentMs: number): AgentEntry => ({
  type: "user",
  text,
  attachments: [],
  sentMs,
  doneMs: null,
});
const tool = (title: string, status: AgentToolStatus = "completed"): AgentEntry => ({
  type: "tool",
  id: title,
  title,
  kind: "read",
  status,
  locations: [],
  output: null,
  diffs: [],
});
const kinds = (rows: ConversationRow[]) => rows.map((row) => row.kind);

/** The rows a game's conversation shows while the agent works: the done steps folded. */
function atWork(entries: AgentEntry[]) {
  const rows = conversationRows(entries, 0);
  const turn = workingTurn(entries, 0);
  return { turn, rows: turn ? foldTurnRows(splitRowsAt(rows, turn.reply), new Map([[turn.user, turn]])) : rows };
}

describe("a turn at work folds its finished steps", () => {
  it("keeps the message and the step at work in view, the done steps in one line", () => {
    const entries = [
      user("Keep the ball inside", 1000),
      tool("Played the run to where the ball leaves"),
      tool("Asked why ball.x was 331 there"),
      tool("Changed ball.luau"),
      tool("Giving crate_a a body to push", "running"),
    ];
    const { turn, rows } = atWork(entries);
    expect(turn).toEqual({ user: 0, reply: 4, sentMs: 1000, doneMs: null });
    // The message, the three done steps as one fold, and the step at work.
    expect(kinds(rows)).toEqual(["entry", "turn", "entry"]);
    const fold = rows[1] as Extract<ConversationRow, { kind: "turn" }>;
    expect(
      fold.rows.flatMap((row) => (row.kind === "process" ? row.entries.map((e) => e.index) : [row.index])),
    ).toEqual([1, 2, 3]);
    expect(rows[2]).toMatchObject({ kind: "entry", index: 4 });
  });

  it("with nothing running, the latest step is the one at work", () => {
    const entries = [user("Go", 1), tool("One"), tool("Two"), tool("Three")];
    expect(workingTurn(entries, 0)?.reply).toBe(3);
  });

  it("does not fold a single done step, nor work with something waiting for the person", () => {
    expect(workingTurn([user("Go", 1), tool("One"), tool("Two", "running")], 0)).toBeNull();
    const asking: AgentEntry = { type: "question", id: "q", title: "Which?", questions: [], chosen: null };
    expect(workingTurn([user("Go", 1), tool("One"), asking, tool("Two"), tool("Three", "running")], 0)).toBeNull();
  });

  it("folds the last turn only, from its own message", () => {
    const entries = [
      user("First", 1),
      tool("A"),
      tool("B"),
      user("Then", 2),
      tool("C"),
      tool("D"),
      tool("E", "running"),
    ];
    expect(workingTurn(entries, 0)).toMatchObject({ user: 3, reply: 6 });
  });
});

describe("the fold's time while the agent works", () => {
  it("is the turn's clock when its last folded step was seen to finish, and none for a step never seen running", async () => {
    const { noteSteps, stepDoneAt, resetStepTimes } = await import("./stepTimes");
    resetStepTimes();
    const running = [user("Go", 1_000), tool("One", "running")];
    noteSteps("t", running, 5_000);
    noteSteps("t", [user("Go", 1_000), tool("One"), tool("Two"), tool("Three", "running")], 43_000);
    expect(stepDoneAt("t", "One")).toBe(43_000);
    // "Two" was never seen running: no time is made up for it.
    expect(stepDoneAt("t", "Two")).toBeUndefined();
    const entries = [user("Go", 1_000), tool("One"), tool("Two"), tool("Three", "running")];
    expect(workingTurn(entries, 0, (call) => stepDoneAt("t", call))?.doneMs).toBeNull();
    noteSteps("t", [user("Go", 1_000), tool("One"), tool("Two"), tool("Three"), tool("Four", "running")], 61_000);
    const later = [user("Go", 1_000), tool("One"), tool("Two"), tool("Three"), tool("Four", "running")];
    expect(workingTurn(later, 0, (call) => stepDoneAt("t", call))).toMatchObject({ sentMs: 1_000, doneMs: 61_000 });
  });
});
