import { describe, expect, it } from "vitest";
import { changedBy, thingChangedBy } from "./changedBy";
import type { HandWrite } from "./hands";
import type { Hand } from "./party";

const wrote = (entity: string, component: string, field: string, step: number) => ({ entity, component, field, step });
const hand = (n: number, who: string, kind: Hand["kind"], last_write: Hand["last_write"] = null): Hand => ({
  hand: n,
  who,
  kind,
  connected: true,
  tag: null,
  last_write,
});
const w = (hand: number, n: number, name: string, step: number, what = "world.set"): HandWrite => ({
  hand,
  n,
  what,
  name,
  step,
  line: null,
});
const walker = { id: "e8.0", name: "walker" };

describe("who last changed a value", () => {
  it("names the agent whose hand the engine saw write it last, with the step", () => {
    const hands = [hand(1, "You", "person"), hand(2, "Kestrel", "agent", wrote("walker", "Mover", "push", 362))];
    const writes = [w(2, 4, "walker", 362)];
    expect(changedBy(hands, writes, walker, "Mover", "push")).toEqual({ who: "Kestrel", tone: "blu", step: 362 });
    // Another value of the thing, another thing: not known, so nothing.
    expect(changedBy(hands, writes, walker, "Mover", "mass")).toBeNull();
    expect(changedBy(hands, writes, { id: "e3.0", name: "player" }, "Mover", "push")).toBeNull();
  });

  it("knows a thing with no name by its id", () => {
    const hands = [hand(2, "Kestrel", "agent", wrote("e6.0", "Transform", "x", 10))];
    expect(changedBy(hands, [], { id: "e6.0", name: null }, "Transform", "x")?.who).toBe("Kestrel");
  });

  it("says nothing of a value a person wrote, or wrote after the agent", () => {
    const you = hand(1, "You", "person", wrote("walker", "Mover", "push", 362));
    const kestrel = hand(2, "Kestrel", "agent", wrote("walker", "Mover", "push", 362));
    expect(changedBy([you], [w(1, 1, "walker", 362)], walker, "Mover", "push")).toBeNull();
    // The same step: the session's one counter says whose write is the newer.
    expect(
      changedBy([you, kestrel], [w(2, 4, "walker", 362), w(1, 5, "walker", 362)], walker, "Mover", "push"),
    ).toBeNull();
    expect(
      changedBy([you, kestrel], [w(1, 4, "walker", 362), w(2, 5, "walker", 362)], walker, "Mover", "push")?.who,
    ).toBe("Kestrel");
  });

  it("takes the newer of two agents, each in its own colour", () => {
    const kestrel = hand(2, "Kestrel", "agent", wrote("walker", "Mover", "push", 300));
    const wren = hand(3, "Wren", "agent", wrote("walker", "Mover", "push", 420));
    const writes = [w(2, 4, "walker", 300), w(3, 6, "walker", 420)];
    expect(changedBy([kestrel, wren], writes, walker, "Mover", "push")).toEqual({
      who: "Wren",
      tone: "ag2",
      step: 420,
    });
  });

  it("says of a thing the agent that last changed a value of it", () => {
    const kestrel = hand(2, "Kestrel", "agent", wrote("walker", "Mover", "push", 300));
    expect(thingChangedBy([kestrel], [w(2, 4, "walker", 300)], walker)?.who).toBe("Kestrel");
    expect(thingChangedBy([kestrel], [], { id: "e3.0", name: "player" })).toBeNull();
    expect(thingChangedBy([hand(1, "You", "person", wrote("walker", "Mover", "push", 300))], [], walker)).toBeNull();
  });
});
