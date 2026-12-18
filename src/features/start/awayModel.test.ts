import { beforeEach, describe, expect, it } from "vitest";
import type { AgentEntry, AgentTask } from "@/bindings";
import { awayItems, dismiss, dismissedOf, inGame, markSeen, seenAt } from "./awayModel";

const GAME = "/Users/me/Games/ballast";

const task = (id: string, status: string, updatedMs: number, more: Partial<AgentTask> = {}): AgentTask =>
  ({
    id,
    title: id,
    provider: id.split("-")[0],
    model: null,
    status,
    isolation: "local",
    cwd: GAME,
    projectRoot: GAME,
    branch: null,
    base: null,
    baseCommit: null,
    error: null,
    createdMs: null,
    updatedMs,
    config: [],
    commands: [],
    usage: null,
    queue: [],
    ...more,
  }) as unknown as AgentTask;

describe("while you were away", () => {
  beforeEach(() => localStorage.clear());

  it("says what moved since the person left, what waits for them first", () => {
    const entries = new Map<string, AgentEntry[]>([
      [
        "claude-1",
        [
          { type: "user", text: "Make the crate heavier\nand slower", attachments: [], sentMs: 1100, doneMs: 1280 },
          {
            type: "tool",
            id: "t",
            title: "Edit",
            kind: "edit",
            status: "completed",
            locations: [],
            output: null,
            diffs: [{ path: `${GAME}/ball.luau` }, { path: `${GAME}/room1.toml` }],
            endedMs: 1200,
          },
        ] as unknown as AgentEntry[],
      ],
      [
        "codex-1",
        [{ type: "permission", id: 1, title: "Edit slime.luau", options: [], chosen: null }] as unknown as AgentEntry[],
      ],
    ]);
    const items = awayItems(
      [
        task("claude-1", "ready", 1300, {
          usage: { used: 18_400, size: 200_000, cost: { amount: 0.42, currency: "USD" } },
        }),
        task("codex-1", "needsInput", 1250),
        task("gemini-1", "ready", 900),
        task("other-1", "ready", 1300, { projectRoot: "/Users/me/Games/other", cwd: "/Users/me/Games/other" }),
      ],
      entries,
      GAME,
      1000,
      new Set(),
    );
    expect(items.map((i) => [i.task, i.kind])).toEqual([
      ["codex-1", "needsYou"],
      ["claude-1", "done"],
    ]);
    expect(items[0]!.says).toBe("Edit slime.luau");
    expect(items[1]).toMatchObject({
      asked: "Make the crate heavier",
      changed: ["ball.luau", "room1.toml"],
      seconds: 0,
      tokens: 18_400,
      cost: "0.42 USD",
    });
  });

  it("forgets what was marked seen, and what was dismissed until it moves again", () => {
    expect(seenAt(GAME)).toBe(0);
    markSeen(GAME, 5000);
    expect(seenAt(GAME)).toBe(5000);
    dismiss(GAME, "claude-1@1300");
    const items = awayItems([task("claude-1", "ready", 1300)], new Map(), GAME, 0, dismissedOf(GAME));
    expect(items).toEqual([]);
    expect(awayItems([task("claude-1", "ready", 1400)], new Map(), GAME, 0, dismissedOf(GAME))).toHaveLength(1);
  });

  it("names a file by its place in the game's folder", () => {
    expect(inGame("C:\\Games\\ballast\\art\\a.png", "C:\\Games\\ballast")).toBe("art/a.png");
    expect(inGame("/elsewhere/x.luau", GAME)).toBe("/elsewhere/x.luau");
  });
});
