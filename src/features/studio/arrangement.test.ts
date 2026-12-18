import { describe, expect, it } from "vitest";
import { toggleArrangement, useArrangement } from "./arrangement";
import { tokens } from "./lineWords";

describe("the Game layout's arrangement", () => {
  it("goes to Debug and back from the same command", () => {
    toggleArrangement("debug");
    expect(useArrangement.getState().arrangement).toBe("debug");
    toggleArrangement("debug");
    expect(useArrangement.getState().arrangement).toBe("game");
  });
});

describe("a line of Luau in words of a kind", () => {
  it("names Luau's words, strings, numbers and a comment, and leaves the rest plain", () => {
    expect(tokens('    local x = get(e, "Transform", "x") -- here')).toEqual([
      { text: "    ", kind: null },
      { text: "local", kind: "k" },
      { text: " x = get(e, ", kind: null },
      { text: '"Transform"', kind: "s" },
      { text: ", ", kind: null },
      { text: '"x"', kind: "s" },
      { text: ") ", kind: null },
      { text: "-- here", kind: "c" },
    ]);
    expect(tokens("if a >= 15 then")).toEqual([
      { text: "if", kind: "k" },
      { text: " a >= ", kind: null },
      { text: "15", kind: "n" },
      { text: " ", kind: null },
      { text: "then", kind: "k" },
    ]);
  });
});
