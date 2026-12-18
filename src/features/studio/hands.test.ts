import { describe, expect, it } from "vitest";
import { handLanes, heldThings, markLabel, tones, whoWrote, type HandWrite } from "./hands";
import type { Hand } from "./party";

const you: Hand = { hand: 1, who: "You", kind: "person", connected: true, tag: null };
const claude: Hand = { hand: 2, who: "Claude", kind: "agent", connected: true, tag: "t1" };
const codex: Hand = { hand: 3, who: "Codex", kind: "agent", connected: true, tag: null };
const w = (
  hand: number,
  n: number,
  what: string,
  name: string,
  step: number,
  line: number | null = null,
): HandWrite => ({
  hand,
  n,
  what,
  name,
  step,
  line,
});
const running = (task: string) => (task === "t1" ? ("running" as const) : undefined);
const none = () => undefined;

describe("hands seen at work", () => {
  it("draws no lane while only the person is in the game", () => {
    expect(handLanes([you], [w(1, 1, "world.set", "ground", 0)], null, none)).toEqual([]);
  });

  it("gives each hand a lane: the person first, a mark a change, named as the engine names it", () => {
    const lanes = handLanes(
      [claude, you],
      [
        w(1, 1, "world.set", "ground", 0),
        w(2, 3, "script.reload", "main.luau", 30, 630),
        w(2, 4, "world.set", "crate", 42),
      ],
      null,
      running,
    );
    expect(lanes.map((l) => l.who)).toEqual(["You", "Claude"]);
    expect(lanes[0]!).toMatchObject({ tone: null, head: null, marks: [{ step: 0, label: "ground" }] });
    expect(lanes[1]!.marks.map((m) => m.label)).toEqual(["main.luau:630", "crate"]);
    expect(lanes[1]!).toMatchObject({ tone: "blu", task: "t1", working: true });
  });

  it("stands an agent's playhead on the step of the last thing the engine saw it do", () => {
    const writes = [w(2, 3, "world.set", "crate", 42)];
    expect(handLanes([you, claude], writes, null, running)[1]!.head).toBe(42);
    // It moved the run after its change: the playhead is where it moved it to.
    expect(handLanes([you, claude], writes, { hand: 2, n: 4, step: 100, what: "game.seek" }, running)[1]!.head).toBe(
      100,
    );
    // Another hand's move of the run is not its own.
    expect(handLanes([you, claude], writes, { hand: 1, n: 4, step: 100, what: "game.seek" }, running)[1]!.head).toBe(
      42,
    );
    // Its turn over, it has no playhead; a hand with no conversation here keeps the engine's word.
    expect(handLanes([you, claude], writes, null, () => "ready")[1]!.head).toBeNull();
    expect(handLanes([you, claude], writes, null, none)[1]!.head).toBe(42);
    // Nothing seen of it yet: no playhead.
    expect(handLanes([you, claude], [], null, running)[1]!.head).toBeNull();
  });

  it("gives a hand that left the game its lane while it has changes, and no playhead", () => {
    const left = { ...codex, connected: false, writes: 1 };
    const lanes = handLanes([you, left], [w(3, 2, "world.set", "lift", 9)], null, none);
    expect(lanes[1]!).toMatchObject({ who: "Codex", head: null, task: null });
    expect(handLanes([you, { ...codex, connected: false, writes: 0 }], [], null, none)).toEqual([]);
  });

  it("colours agents by the order of their hands", () => {
    expect([...tones([codex, you, claude]).entries()]).toEqual([
      [2, "blu"],
      [3, "ag2"],
    ]);
  });

  it("names a change by its thing, or its file and line", () => {
    expect(markLabel({ name: "ball.luau", line: 14 })).toBe("ball.luau:14");
    expect(markLabel({ name: "crate_a", line: null })).toBe("crate_a");
  });
});

describe("what a hand holds", () => {
  const writes = [
    w(2, 3, "world.set", "ball", 10),
    w(2, 4, "script.reload", "ball.luau", 10, 14),
    w(2, 5, "world.set", "crate", 42),
  ];

  it("is the thing of its newest change, filled while its conversation works", () => {
    expect(heldThings([you, claude], writes, running)).toEqual([
      { name: "ball", hand: 2, who: "Claude", tone: "blu", mark: "earlier" },
      { name: "crate", hand: 2, who: "Claude", tone: "blu", mark: "now" },
    ]);
  });

  it("is outlined when its turn is over or it has no conversation here", () => {
    expect(heldThings([you, claude], writes, () => "ready").at(-1)?.mark).toBe("changed");
    expect(heldThings([you, claude], writes, none).at(-1)?.mark).toBe("changed");
  });

  it("names nothing for a hand that left, a file, or a thing taken out of the game", () => {
    expect(heldThings([you, { ...claude, connected: false }], writes, running)).toEqual([]);
    expect(heldThings([claude], [w(2, 4, "script.reload", "ball.luau", 10, 14)], running)).toEqual([]);
    const out = [...writes, w(2, 6, "world.despawn", "crate", 50)];
    expect(heldThings([claude], out, running)).toEqual([
      { name: "ball", hand: 2, who: "Claude", tone: "blu", mark: "now" },
    ]);
  });

  it("gives a thing two hands are on to the one at work", () => {
    const both = [...writes, w(3, 6, "world.set", "crate", 44)];
    const held = heldThings([you, claude, codex], both, running);
    expect(held.find((t) => t.name === "crate")).toMatchObject({ who: "Claude", mark: "now" });
  });
});

describe("whose a file's change is", () => {
  const hands = [you, claude, codex];
  it("is the agent whose hand loaded the file again last, in that agent's colour", () => {
    const writes = [
      w(2, 1, "script.reload", "ball.luau", 10),
      w(3, 2, "script.reload", "ball.luau", 20),
      w(2, 3, "script.reload", "hero.luau", 30),
    ];
    expect(whoWrote("ball.luau", hands, writes)).toEqual({ who: "Codex", tone: "ag2" });
    expect(whoWrote("hero.luau", hands, writes)).toEqual({ who: "Claude", tone: "blu" });
  });
  it("is nobody's when the person loaded it last, when no hand did, or before the engine has said", () => {
    const writes = [w(2, 1, "script.reload", "ball.luau", 10), w(1, 2, "script.reload", "ball.luau", 20)];
    expect(whoWrote("ball.luau", hands, writes)).toBeNull();
    expect(whoWrote("room1.toml", hands, [w(2, 1, "world.set", "crate_a", 10)])).toBeNull();
    expect(whoWrote("ball.luau", null, null)).toBeNull();
  });
});
