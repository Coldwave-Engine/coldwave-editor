import { describe, expect, it } from "vitest";
import { tx } from "@/platform/i18n";
import type { EngineNil } from "@/platform/ipc";
import { nilMarks } from "./stop";
import { nilNames, nilWhy, nilWords, whyKey, writerPlace } from "./stopNil";

const nil = (over: Partial<EngineNil>): EngineNil => ({
  name: "state.speed",
  how: "arithmetic",
  key: null,
  op: "mul",
  also: [],
  since: null,
  lastWritten: null,
  ...over,
});

describe("the value a failed step found with none, in a person's words", () => {
  it("says what the script tried to do with it, by the engine's word for the operator", () => {
    const said = (op: string | null) => nilWords(nil({ op }), tx);
    expect(said("mul")).toBe("state.speed has no value, so it cannot be multiplied.");
    expect(said("add")).toBe("state.speed has no value, so it cannot be added.");
    expect(said("sub")).toBe("state.speed has no value, so it cannot be subtracted.");
    for (const op of ["div", "idiv", "mod"])
      expect(said(op)).toBe("state.speed has no value, so it cannot be divided.");
    expect(said("pow")).toBe("state.speed has no value, so it cannot be raised to a power.");
    expect(said("unm")).toBe("state.speed has no value, so it cannot be made negative.");
    // An operator this editor has no word for is still arithmetic.
    expect(said(null)).toBe("state.speed has no value, so nothing can be worked out with it.");
  });

  it("says a comparison, a joining and a length, and an index and a call as before", () => {
    expect(nilWords(nil({ how: "compare", op: ">" }), tx)).toBe("state.speed has no value, so it cannot be compared.");
    expect(nilWords(nil({ how: "concatenate", op: ".." }), tx)).toBe(
      "state.speed has no value, so it cannot be joined to text.",
    );
    expect(nilWords(nil({ how: "length", op: "#" }), tx)).toBe(
      "state.speed has no value, so it has no length to read.",
    );
    expect(nilWords(nil({ name: "state.boss", how: "index", key: "hp", op: null }), tx)).toBe(
      "state.boss has no value, so it has no hp to read.",
    );
    expect(nilWords(nil({ name: "t.go", how: "call", op: null }), tx)).toBe(
      "t.go has no value, so it cannot be called.",
    );
  });

  it("names every value it may be when the engine cannot tell which, and leaves a use it has no words for to the engine", () => {
    const either = nil({ name: "state.n", how: "compare", op: ">", also: ["state.best"] });
    expect(nilNames(either)).toEqual(["state.n", "state.best"]);
    expect(nilWords(either, tx)).toBe("state.n or state.best has no value, so it cannot be compared.");
    expect(nilWords(nil({ name: "a", also: ["b", "c"] }), tx)).toBe(
      "a, b or c has no value, so it cannot be multiplied.",
    );
    expect(nilWords(nil({ how: "sing" }), tx)).toBeNull();
    // The pinned engine's record has no `also`, `op` or `lastWritten`.
    const older = { name: "state.boss", how: "index", key: "hp", since: 4 } as EngineNil;
    expect(nilNames(older)).toEqual(["state.boss"]);
    expect(nilWords(older, tx)).toBe("state.boss has no value, so it has no hp to read.");
    expect(writerPlace(older)).toBeNull();
    expect(nilWhy(older, tx)).toBeNull();
  });

  it("answers why from the line the engine says last wrote it, or that it never had one", () => {
    const wrote = { name: "lib/lever.luau", file: "/g/lib/lever.luau", line: 8, step: 250 };
    const left = nil({ since: 250, lastWritten: wrote });
    expect(writerPlace(left)).toBe("lever.luau:9");
    expect(nilWhy(left, tx)).toBe(
      "Line 9 of lib/lever.luau left state.speed with no value at step 250, and it has had none since.",
    );
    expect(nilWhy(nil({ since: 0 }), tx)).toBe("Nothing has given state.speed a value since the game started.");
    // No value since a step, and no line seen to take it: nothing to answer, so nothing is offered.
    expect(nilWhy(nil({ since: 41 }), tx)).toBeNull();
    expect(nilWhy(nil({}), tx)).toBeNull();
  });

  it("marks each value on the stopped line where it is written whole", () => {
    const line = "if state.n > 10 and state.best > 0 then";
    expect(nilMarks(line, ["state.n", "state.best"])).toEqual([
      { from: 3, to: 10 },
      { from: 20, to: 30 },
    ]);
    expect(nilMarks(line, ["state.best", "state.n"]).map((at) => at.from)).toEqual([3, 20]);
    expect(nilMarks(line, ["state.boss"])).toEqual([]);
    expect(nilMarks(line, [])).toEqual([]);
  });

  it("keeps an answer to the stop it was asked of", () => {
    const stop = {
      when: "step",
      file: "/g/hero.luau",
      name: "hero.luau",
      line: 7,
      code: "E0302",
      message: "",
    } as const;
    expect(whyKey({ ...stop, nil: nil({}) }, 9)).not.toBe(whyKey({ ...stop, nil: nil({}) }, 10));
    expect(whyKey({ ...stop, nil: nil({}) }, 9)).toBe(whyKey({ ...stop, nil: nil({}) }, 9));
  });
});
