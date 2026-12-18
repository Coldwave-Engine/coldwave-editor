import { describe, expect, it } from "vitest";
import type { Hand, PartyRow } from "./party";
import {
  columnsFor,
  landedOf,
  lengthWords,
  MOST_SHOWN,
  partyGroups,
  thirdLine,
  todayOf,
  tokenWords,
} from "./partyLines";

const row = (over: Partial<PartyRow>): PartyRow => ({
  key: "k",
  who: "Claude 3",
  kind: "agent",
  state: "working",
  asked: "Slimes turn back at ledges",
  last: null,
  minutes: 11,
  seconds: 660,
  proof: null,
  task: "t",
  hand: 3,
  tokens: 141_000,
  ...over,
});
const hand = (over: Partial<Hand>): Hand => ({
  hand: 3,
  who: "Claude 3",
  kind: "agent",
  last_change: { what: "script", name: "slime.luau", line: 9, step: 96, n: 1 },
  ...over,
});

describe("Party in the left column", () => {
  it("writes tokens and lengths as frame 6 does", () => {
    expect([tokenWords(96_000), tokenWords(141_400), tokenWords(1_100_000), tokenWords(812)]).toEqual([
      "96k",
      "141k",
      "1.1 M",
      "812",
    ]);
    expect([lengthWords(11), lengthWords(119)]).toEqual(["11 min", "1 h 59 m"]);
  });

  it("says an agent's file and line, its tokens and its minutes, and a person's place", () => {
    expect(thirdLine(row({}), hand({}), "in Game mode")).toBe("slime.luau:9 · 141k · 11 min");
    expect(
      thirdLine(
        row({ kind: "person", tokens: null }),
        hand({ last_change: { what: "script", name: "hero.luau", line: 3, step: 1, n: 1 } }),
        "in Game mode",
      ),
    ).toBe("hero.luau:3 · in Game mode");
    // A change to a thing's value names no file: no place is said.
    expect(
      thirdLine(row({}), hand({ last_change: { what: "world.set", name: "walker", line: null, step: 504, n: 6 } }), ""),
    ).toBe("141k · 11 min");
    // Not known: left out, never guessed.
    expect(thirdLine(row({ tokens: null, minutes: null }), hand({ last_change: null }), "")).toBe("");
  });

  it("groups people before agents, and Today adds every conversation", () => {
    const rows = [
      row({ key: "a" }),
      row({ key: "you", kind: "person", who: "You", tokens: null, minutes: null }),
      row({ key: "b", tokens: 96_000, minutes: 9 }),
    ];
    const { people, agents } = partyGroups(rows);
    expect(people.map((r) => r.key)).toEqual(["you"]);
    expect(agents.map((r) => r.key)).toEqual(["a", "b"]);
    expect(todayOf(rows)).toEqual({ tokens: 237_000, minutes: 20 });
    expect(todayOf([row({ kind: "person" })])).toBeNull();
  });

  it("counts the line: landed and standing, sent back, held, and landed the first time asked", () => {
    expect(landedOf([])).toBeNull();
    const log = [
      { n: 1, copy: "lip", verdict: "landed", undone: false },
      { n: 2, copy: "paint", verdict: "held", undone: false },
      { n: 3, copy: "paint", verdict: "landed", undone: false },
      { n: 4, copy: "wider", verdict: "landed", undone: true },
    ];
    expect(landedOf(log)).toEqual({ landed: 2, sentBack: 1, held: 1, firstTime: 1 });
  });

  it("stands each one's copy in columns wide enough to read, twelve at most", () => {
    expect([1, 3, 4, 5, 6, 7, 8, 9, 12].map(columnsFor)).toEqual([1, 3, 4, 3, 3, 4, 4, 4, 4]);
    expect(MOST_SHOWN).toBe(12);
  });
});
