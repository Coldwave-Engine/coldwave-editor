/**
 * What `sameData` (settled.ts) calls the same: plain data by content, a Map or a Set by what it
 * holds, and any other object only as itself. A store kept by it (`keepsSame`) takes every
 * write that brings something new: a Map or a Set that changed is never kept as the old one.
 */
import { describe, expect, it } from "vitest";
import { create } from "zustand";
import { keepsSame, sameData } from "./settled";

describe("the same data", () => {
  it("is plain data equal by content", () => {
    expect(sameData({ a: [1, "x", null], b: { c: true } }, { a: [1, "x", null], b: { c: true } })).toBe(true);
    expect(sameData({ a: [1, 2] }, { a: [1, 3] })).toBe(false);
    expect(sameData([1, 2], { 0: 1, 1: 2 })).toBe(false);
  });

  it("is a Map with the same keys and the same data under them", () => {
    expect(sameData(new Map([["a", { n: 1 }]]), new Map([["a", { n: 1 }]]))).toBe(true);
    expect(sameData(new Map([["a", 1]]), new Map([["a", 2]]))).toBe(false);
    expect(sameData(new Map([["a", 1]]), new Map([["b", 1]]))).toBe(false);
    expect(
      sameData(
        new Map([["a", 1]]),
        new Map([
          ["a", 1],
          ["b", 2],
        ]),
      ),
    ).toBe(false);
    expect(sameData(new Map(), {})).toBe(false);
  });

  it("is a Set with the same members", () => {
    expect(sameData(new Set(["a", "b"]), new Set(["b", "a"]))).toBe(true);
    expect(sameData(new Set(["a"]), new Set(["b"]))).toBe(false);
    expect(sameData(new Set(["a"]), new Set(["a", "b"]))).toBe(false);
    expect(sameData(new Set(), [])).toBe(false);
  });

  it("is any other object only when it is the same object", () => {
    expect(sameData(new Date(1), new Date(2))).toBe(false);
    const day = new Date(1);
    expect(sameData(day, day)).toBe(true);
    class Box {
      constructor(readonly at: number) {}
    }
    expect(sameData(new Box(1), new Box(2))).toBe(false);
  });

  it("lets a store kept by it take a Map or a Set that changed", () => {
    const use = create<{ held: Map<string, number>; open: Set<string> }>()(
      keepsSame(() => ({ held: new Map([["a", 1]]), open: new Set(["a"]) })),
    );
    const was = use.getState();
    use.setState({ held: new Map([["a", 1]]), open: new Set(["a"]) });
    expect(use.getState()).toBe(was);
    use.setState({ held: new Map([["a", 2]]), open: new Set(["a", "b"]) });
    expect(use.getState().held.get("a")).toBe(2);
    expect(use.getState().open.has("b")).toBe(true);
  });
});
