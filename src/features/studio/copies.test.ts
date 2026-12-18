import { describe, expect, it } from "vitest";
import type { EngineCopy } from "@/bindings";
import { copyState } from "./copies";

/** A copy as r195's `copy.list` gives one, with what a test changes. */
const copy = (more: Partial<EngineCopy> = {}): EngineCopy =>
  ({ copy: "lip", busy: false, behind: 0, test: null, last_change: null, files: [], says: [], ...more }) as EngineCopy;
const test = (passes: boolean, n: number) => ({ passes, line: "", first: [], n, on: { landing: 0, with: [] } });
const change = (n: number) => ({ what: "file", name: "demo.toml", line: 45, step: 0, n, error: null });

describe("a copy's state word", () => {
  it("says busy first, then behind, then its test, and that a test from before its last change says nothing", () => {
    expect(copyState(copy({ busy: true, behind: 1 })).state).toBe("busy");
    expect(copyState(copy({ behind: 1, test: test(true, 3) })).state).toBe("behind");
    expect(copyState(copy())).toEqual({ word: "not tested", state: "quiet" });
    expect(copyState(copy({ test: test(true, 3), last_change: change(1) }))).toEqual({
      word: "passes",
      state: "passes",
    });
    expect(copyState(copy({ test: test(false, 3), last_change: change(1) })).state).toBe("fails");
    expect(copyState(copy({ test: test(true, 1), last_change: change(2) })).word).toBe("changed since its test");
  });
});
