import { describe, expect, it } from "vitest";
import type { AgentEntry } from "@/bindings";
import { tx } from "@/platform/i18n";
import { firstShows, lastTurn, sceneName, turnCounts, turnTitle, turnUndoWords } from "./turnDone";

const tool = (title: string, status: "completed" | "failed") =>
  ({ type: "tool", id: title, title, kind: "edit", status, locations: [], output: null, diffs: [] }) as AgentEntry;
const asked = (sentMs: number, doneMs: number | null) =>
  ({ type: "user", text: "Keep it inside", attachments: [], sentMs, doneMs }) as AgentEntry;

describe("what came of a turn", () => {
  it("counts the latest turn's steps and those that could not be done, and how long it took", () => {
    const entries = [asked(0, 5000), tool("old", "completed"), asked(10_000, 118_000), tool("a", "completed")];
    entries.push(tool("b", "failed"), tool("c", "completed"));
    expect(lastTurn(entries)).toEqual({ sentMs: 10_000, steps: 3, couldNot: 1, tookMs: 108_000 });
    expect(turnCounts(lastTurn(entries)!, "1:48", tx)).toBe("3 steps · 1:48 · 1 could not");
  });

  it("is nothing for a turn with no step, and says no time while the end is not known", () => {
    expect(lastTurn([asked(0, 10)])).toBeNull();
    const open = lastTurn([asked(0, null), tool("a", "completed")])!;
    expect(open.tookMs).toBeNull();
    expect(turnCounts(open, null, tx)).toBe("1 step");
  });

  it("shows the change from where the game's own run first differs, else from the start", () => {
    const test = { own: true, passed: false, step: 384 } as Parameters<typeof firstShows>[0];
    expect(firstShows(test)).toBe(384);
    expect(firstShows({ ...test!, passed: true })).toBe(0);
    expect(firstShows({ ...test!, own: false })).toBe(0);
    expect(firstShows(null)).toBe(0);
    expect(turnTitle(sceneName("scenes/room1.toml"), 384, tx)).toBe("room1, playable from 0:06.4");
    expect(turnTitle("", 0, tx)).toBe("Playable from 0:00.0");
  });

  it("names the one step of Undo by the files it takes back", () => {
    expect(turnUndoWords(["ball.luau"], tx)).toBe("Undo: change ball.luau");
    expect(turnUndoWords(["ball.luau", "room1.toml"], tx)).toBe("Undo: change 2 files");
  });
});
