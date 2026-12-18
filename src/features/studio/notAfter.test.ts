import { expect, it } from "vitest";
import { firstNotAfter, notAfter } from "./notAfter";

it("finds what a lookbehind would, trying every position", () => {
  const found = (text: string) => [...notAfter(text, /-?\d+(?![\w.])/g, /[\w.]/)].map((m) => [m.index, m[0]]);
  // After a letter the minus is skipped and the number alone still counts, as with (?<![\w.]).
  expect(found("a-5 x12 7 .3 -2")).toEqual([
    [2, "5"],
    [8, "7"],
    [13, "-2"],
  ]);
  expect(firstNotAfter("t.speed speed", /speed/, /[\w.]/)?.index).toBe(8);
  expect(firstNotAfter("t.speed", /speed/, /[\w.]/)).toBeNull();
});
