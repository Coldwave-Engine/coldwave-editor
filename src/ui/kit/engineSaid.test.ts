import { describe, expect, it } from "vitest";
import { engineSaid, withoutCodes } from "./engineSaid";

describe("what the engine said, split for a person", () => {
  it("takes the engine's code off its sentence", () => {
    expect(engineSaid('E0413: profile.steps: "spans" is true for 599 steps')).toEqual({
      code: "E0413",
      sentence: 'profile.steps: "spans" is true for 599 steps',
    });
    expect(engineSaid(new Error("no project is open"))).toEqual({ code: null, sentence: "no project is open" });
    expect(engineSaid({ kind: "io", message: "E0517 · older" })).toEqual({ code: "E0517", sentence: "older" });
    expect(engineSaid(null)).toEqual({ code: null, sentence: "" });
  });

  it("leaves no code and no operating system's number where there are no plainer words", () => {
    expect(withoutCodes("E0400: cannot read art/a.pgn (No such file or directory (os error 2))")).toBe(
      "cannot read art/a.pgn (No such file or directory)",
    );
  });
});
