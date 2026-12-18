import { describe, expect, it } from "vitest";
import type { FileFrom, SourceNote } from "../notes";
import { chainOf, costWords, keptMs } from "./chain";

function from(path: string, note: SourceNote | null): FileFrom {
  return {
    path,
    by: "service",
    note,
    note_file: `${path}.from.toml`,
    hash: "",
    came: null,
    changed: false,
    problem: null,
  };
}

function notes(...files: FileFrom[]) {
  return Object.fromEntries(files.map((file) => [file.path, file]));
}

describe("chainOf", () => {
  const first = from("art/first.png", { chain: "snail", step: 1, cost: "stub · no cost" });
  const second = from("art/second.png", { chain: "snail", step: 2, in: [first.path] });
  const third = from("art/third.png", { chain: "snail", step: 3, in: [second.path] });

  it("reads a chain of one from its note", () => {
    expect(chainOf(notes(first), first.path)).toEqual({
      name: "snail",
      steps: [{ step: 1, path: first.path, note: first.note, earlier: [] }],
    });
  });

  it("reads several steps in order, from any picked step", () => {
    for (const picked of [first, second, third]) {
      expect(chainOf(notes(first, second, third), picked.path)?.steps.map((s) => [s.step, s.path])).toEqual([
        [1, first.path],
        [2, second.path],
        [3, third.path],
      ]);
    }
  });

  it("orders by the recorded step even when notes arrive out of order", () => {
    expect(chainOf(notes(third, first, second), second.path)).toEqual(chainOf(notes(first, second, third), first.path));
  });

  it("shows no chain for a note without chain, no note, or an unread file", () => {
    const old = from("art/old.png", { by: "stub", step: 1 });
    const hand = from("art/hand.png", null);
    for (const path of [old.path, hand.path, "unread.png"]) {
      expect(chainOf(notes(first, old, hand), path)).toBeNull();
    }
  });

  it("keeps two interleaved chains separate", () => {
    const otherFirst = from("art/other.png", { chain: "tree", step: 1 });
    const otherSecond = from("art/other2.png", { chain: "tree", step: 2 });
    const all = notes(first, otherSecond, third, otherFirst, second);
    expect(chainOf(all, second.path)).toEqual(chainOf(notes(first, second, third), first.path));
    expect(chainOf(all, otherSecond.path)).toEqual(chainOf(notes(otherFirst, otherSecond), otherFirst.path));
  });

  it("the later kept file is the step; the earlier file stays listed whichever is picked", () => {
    const early = from("art/early.png", { chain: "snail", step: 2, kept: "2026-11-27T10:00:00Z" });
    const later = from("art/later.png", { chain: "snail", step: 2, kept: "@1795777200" });
    for (const all of [notes(first, later, early), notes(early, first, later)]) {
      for (const picked of [early, later]) {
        const chain = chainOf(all, picked.path)!;
        expect(chain.steps).toHaveLength(2);
        expect(chain.steps[1]).toEqual({
          step: 2,
          path: later.path,
          note: later.note,
          earlier: [{ path: early.path, note: early.note }],
        });
      }
    }
  });

  it("lists multiple earlier keeps latest first without rewriting any note", () => {
    const oldest = from("art/oldest.png", { chain: "snail", step: 1, kept: "@1" });
    const middle = from("art/middle.png", { chain: "snail", step: 1, kept: "@2" });
    const latest = from("art/latest.png", { chain: "snail", step: 1, kept: "@3" });
    const all = notes(middle, latest, oldest);
    const before = structuredClone(all);
    expect(chainOf(all, oldest.path)?.steps[0]?.earlier.map((f) => f.path)).toEqual([middle.path, oldest.path]);
    expect(all).toEqual(before);
  });
});

describe("keptMs", () => {
  it("reads ISO timestamps and seconds written by a keep", () => {
    expect(keptMs({ kept: "2026-11-27T11:00:00Z" })).toBe(1795777200000);
    expect(keptMs({ kept: "@1795777200" })).toBe(1795777200000);
    expect(keptMs({ kept: "@1.25" })).toBe(1250);
    expect(keptMs({ kept: "@0" })).toBe(0);
  });

  it("uses zero for a missing or unreadable time", () => {
    for (const kept of [undefined, "", "not a time", "@wrong", "@Infinity"]) {
      expect(keptMs({ kept })).toBe(0);
    }
  });
});

describe("costWords", () => {
  it("uses the stub's no-cost words when no cost was saved", () => {
    expect(costWords({ by: "stub" })).toBe("stub · no cost");
    expect(costWords({ service: "stub" })).toBe("stub · no cost");
    expect(costWords({ service: "stub", cost: "stub · no cost" })).toBe("stub · no cost");
  });

  it("shows an old stub cost as written", () => {
    expect(costWords({ service: "stub", cost: "0.00 · stub" })).toBe("0.00 · stub");
    expect(costWords({ by: "stub", cost: "0.00 · stub" })).toBe("0.00 · stub");
  });

  it("preserves saved words and does not invent a cost for another note", () => {
    expect(costWords({ cost: "as saved" })).toBe("as saved");
    expect(costWords({})).toBe("");
  });
});
