import { describe, expect, it } from "vitest";
import type { EngineChangeTested, EngineCopyLanded, EngineLanding } from "@/bindings";
import { copyTestWords, entryWords, landedWords, rebasedWords, refusedWords, testWords, whyOf } from "./copyWords";

/** The engine's own sentences and answers, as r195 wrote them. */
const HELD =
  "Not landed: on top of landing 1 (agent-a, demo.toml:45), at step 0 note_5.Rect.w is 16.0 and was 14.0 with the change alone; last written by scene demo.toml:45. It said Rect, and so did a change under it: together, that part is not what the change made it alone. copy.rebase puts this copy on landing 1, and the change is played alone there.";
const CLASH =
  'E0477: copy.land wrote nothing: demo.toml: line 45 of this copy and line 45 of the game as it is now were both changed since the copy\'s base, by landing 1 (the copy "lip", agent-a). To go on, make those lines of the copy what the game has now (in /dev/acme-api), copy.rebase, and change them again on top.';
const heldTest = {
  passes: false,
  line: HELD.slice("Not landed: ".length),
  differs: {
    step: 0,
    entity: "note_5",
    component: "Rect",
    field: "w",
    value: "16.0",
    was: "14.0",
    writer: "scene demo.toml:45",
    said: null,
  },
  on: { landing: 1, with: [] },
  stages: [
    { name: "loads", passes: true, line: "the change loads" },
    { name: "plays", passes: false, line: "at step 0 …" },
  ],
} as EngineChangeTested;

/** No code, command, undo command or path is ever the words a person reads. */
const plain = (text: string) => expect(text).not.toMatch(/E04|copy\.|project\.undo|(^|\s)\//);

describe("the engine's answers about copies, in the product's words", () => {
  it("says a held landing as Held, the part, both values and the landing under it", () => {
    const said = landedWords({ landed: false, line: HELD, test: heldTest, wrote: [] } as EngineCopyLanded);
    expect([said.state, said.word, said.short]).toEqual([
      "held",
      "Held",
      "note_5.Rect.w is 16.0 with landing 1 under it, 14.0 alone",
    ]);
    plain(said.short);
    expect(said.why).toBe(HELD);
  });

  it("says a clash as Not landed with the file and its line, its sentence behind Why with no path", () => {
    const said = refusedWords("land", CLASH);
    expect([said.state, said.word, said.short]).toEqual([
      "refused",
      "Not landed",
      "line 45 of demo.toml changed on both sides since this copy began",
    ]);
    expect(said.why).not.toContain("/dev/acme-api");
    expect(refusedWords("rebase", CLASH.replace("copy.land", "copy.rebase")).word).toBe("Not rebased");
  });

  it("says a sentence it does not know by its word alone, the sentence behind Why", () => {
    const said = refusedWords("land", "E0499: something new");
    expect([said.word, said.short, said.why]).toEqual(["Not landed", "", "E0499: something new"]);
    expect(refusedWords("undo", "E0470: project.undo changed nothing: change 5 is not the next").short).toBe(
      "the latest landing is taken back first",
    );
  });

  it("says a landing, a rebase and a passing test in short words", () => {
    const landed = landedWords({
      landed: true,
      landing: 1,
      change: 1,
      line: "Landed as landing 1: 2 files written as change 1, which project.undo takes back.",
      wrote: [
        { path: "demo.toml", sha256: "" },
        { path: "game.toml", sha256: "" },
      ],
    } as EngineCopyLanded);
    expect([landed.word, landed.short]).toEqual(["Landed", "landing 1: demo.toml, game.toml"]);
    expect(rebasedWords({ copy: "paint", base: { landing: 1 }, merged: ["demo.toml"] }).short).toBe(
      "on landing 1: demo.toml merged",
    );
    const passes = testWords({
      passes: true,
      line: "differs from the game as served only where it said: Rect (first at step 0); 360 steps, 0 shots",
      said: [{ part: "Rect", from: 0, first_differs: 0 }],
    } as EngineChangeTested);
    expect([passes.word, passes.short]).toEqual(["Passes", "differs only where it said: Rect from step 0"]);
    const kept = copyTestWords({ passes: true, line: "", first: [{ part: "Rect", step: 0 }], n: 3 });
    expect(kept.short).toBe("differs only where it said: Rect from step 0");
  });

  it("says the line's entries from what the log keeps", () => {
    const held = entryWords({ n: 2, copy: "paint", verdict: "held", line: HELD } as EngineLanding);
    expect([held.word, held.short]).toEqual(["Held", "note_5.Rect.w is 16.0 with landing 1 under it, 14.0 alone"]);
    const landed = entryWords({
      n: 1,
      copy: "lip",
      verdict: "landed",
      landing: 1,
      line: "Landed as landing 1",
      files: [{ path: "demo.toml", from: 45, to: 45 }],
    } as EngineLanding);
    expect([landed.word, landed.short]).toEqual(["Landed 1", "demo.toml:45"]);
    // A landing of an earlier session (r196: change and undone null): said so, no undo.
    const earlier = entryWords({
      n: 1,
      copy: "lip",
      verdict: "landed",
      landing: 1,
      change: null,
      undone: null,
      line: "",
      files: [{ path: "demo.toml", from: 45, to: 45 }],
    } as EngineLanding);
    expect(earlier.short).toBe("demo.toml:45 · in an earlier session");
    expect(entryWords({ n: 1, copy: "lip", verdict: "landed", undone: true, line: "" } as EngineLanding).word).toBe(
      "Taken back",
    );
  });

  it("takes a folder's path out of the engine's sentence", () => {
    expect(whyOf("make those lines what the game has now (in /dev/acme-api), and again")).toBe(
      "make those lines what the game has now, and again",
    );
  });
});
