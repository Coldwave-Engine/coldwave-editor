import { describe, expect, it } from "vitest";
import { wordsOf } from "./Words";

describe("a sentence with names in it", () => {
  it("takes the names out of their backticks", () => {
    expect(wordsOf("E0414: `Rect` has no field `colour`")).toEqual([
      { name: false, text: "E0414: " },
      { name: true, text: "Rect" },
      { name: false, text: " has no field " },
      { name: true, text: "colour" },
    ]);
    expect(wordsOf("`main.luau` line 3")).toEqual([
      { name: true, text: "main.luau" },
      { name: false, text: " line 3" },
    ]);
  });

  it("leaves a lone backtick and an empty pair as words", () => {
    expect(wordsOf("it's a ` tick")).toEqual([{ name: false, text: "it's a ` tick" }]);
    expect(wordsOf("two `` ticks")).toEqual([{ name: false, text: "two `` ticks" }]);
    expect(wordsOf("")).toEqual([]);
  });
});
