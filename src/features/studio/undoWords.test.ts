/** Undo and redo name the step they take: what was done, never another kind of step's words. */
import { describe, expect, it } from "vitest";
import { tx } from "@/platform/i18n";
import { fileStepWords, redoWords, undoWords } from "./undoWords";

describe("the words of undo and redo", () => {
  it("say what Undo would take back, by the kind of step", () => {
    const of = (kind: string, files: string[], what?: string) => undoWords({ kind, files, what }, tx);
    expect(of("kept", ["ball.luau"])).toBe("Undo: kept ball.luau");
    expect(of("putBack", ["a.luau", "b.luau"])).toBe("Undo: put back 2 files");
    // A rename is named as one: the step's files are the name before, the name after, then what was written.
    expect(of("renamed", ["wind.luau", "gust.luau", "game.toml"])).toBe("Undo: rename wind.luau to gust.luau");
    expect(of("file:script", ["wind.luau"])).toBe("Undo: add wind.luau to the game");
    expect(of("files", ["wind.luau", "game.toml"], "removed")).toBe("Undo: remove wind.luau");
    expect(of("files", ["game.toml", "shots/title.png"], "accepted")).toBe("Undo: accept game.toml");
    expect(of("files", ["game.toml"], "clip")).toBe("Undo: change a clip in game.toml");
    expect(of("files", ["game.toml"], "tuning")).toBe("Undo: write the tuning to game.toml");
    expect(of("files", ["art/a.png", "art/b.png"], "brought")).toBe("Undo: bring in 2 files");
    // Files written for nobody said what, and a value: by the file.
    expect(of("files", ["art/hero.png"])).toBe("Undo: the last step in art/hero.png");
    expect(of("value", ["demo.toml"])).toBe("Undo: the last step in demo.toml");
    expect(of("thing", [])).toBe("Undo: the last step");
  });

  it("say what Redo would make again when it is a decision", () => {
    expect(redoWords({ kind: "kept", files: ["ball.luau"] }, tx)).toBe("Redo: kept ball.luau");
    expect(redoWords({ kind: "putBack", files: ["a.luau", "b.luau"] }, tx)).toBe("Redo: put back 2 files");
    expect(redoWords({ kind: "value", files: ["demo.toml"] }, tx)).toBe("Redo: the last undone step");
  });

  it("name a step of files undone or redone by what it had done", () => {
    const said = (did: string | undefined, files: string[]) =>
      (["fileBack", "fileAgain"] as const).map((kind) => fileStepWords({ kind, files, did }, tx));
    // A Remove undone puts the file back: it is not an Add that was undone.
    expect(said("removed", ["wind.luau", "game.toml"])).toEqual([
      "Undone: Remove wind.luau",
      "Redone: Remove wind.luau",
    ]);
    expect(said("added", ["wind.luau"])).toEqual([
      "Undone: Add wind.luau to the game",
      "Redone: Add wind.luau to the game",
    ]);
    expect(said("renamed", ["wind.luau", "gust.luau", "game.toml"])).toEqual([
      "Undone: Rename wind.luau to gust.luau",
      "Redone: Rename wind.luau to gust.luau",
    ]);
    expect(said("accepted", ["game.toml", "shots/title.png"])).toEqual([
      "Undone: Accept game.toml",
      "Redone: Accept game.toml",
    ]);
    // A clip's speed edited in the project file, the tuning written to it, files brought into the game.
    expect(said("clip", ["game.toml"])).toEqual([
      "Undone: Change a clip in game.toml",
      "Redone: Change a clip in game.toml",
    ]);
    expect(said("tuning", ["game.toml"])).toEqual([
      "Undone: Write the tuning to game.toml",
      "Redone: Write the tuning to game.toml",
    ]);
    expect(said("brought", ["art/hero.png"])).toEqual([
      "Undone: Bring in art/hero.png",
      "Redone: Bring in art/hero.png",
    ]);
    expect(said("brought", ["art/a.png", "art/b.png"])).toEqual([
      "Undone: Bring in 2 files",
      "Redone: Bring in 2 files",
    ]);
    expect(said("written", ["art/hero.png"])).toEqual([
      "Undone: art/hero.png is as it was before",
      "Redone: art/hero.png is written again",
    ]);
    expect(said("written", ["art/hero.png", "game.toml"])).toEqual([
      "Undone: 2 files are as they were before",
      "Redone: 2 files are written again",
    ]);
  });
});
