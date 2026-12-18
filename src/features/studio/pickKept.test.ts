/** The pick across the game's things read again (pickKept.ts): the same thing by name, never another. */
import { describe, expect, it } from "vitest";
import { pickKept } from "./pickKept";

const things = (...rows: [string, string | null][]) => rows.map(([id, name]) => ({ id, name }));

describe("the pick, when the game's things are read again", () => {
  const before = things(["e1.0", "ground"], ["e2.0", "hero"], ["e3.0", "plate"]);

  it("stays on the thing while it is there under its id and name", () => {
    expect(pickKept("e2.0", before, before)).toBe("e2.0");
    expect(pickKept(null, before, before)).toBeNull();
  });

  it("follows the name when the game is loaded again and the ids go to other things", () => {
    // As the real engine did after a file was renamed: the hero's id is now the plate's.
    const loaded = things(["e1.0", "ground"], ["e2.0", "plate"], ["e3.0", "hero"]);
    expect(pickKept("e2.0", before, loaded)).toBe("e3.0");
  });

  it("lets go, and never takes another thing, when the picked thing is not in the game as loaded", () => {
    const loaded = things(["e1.0", "ground"], ["e2.0", "plate"]);
    expect(pickKept("e2.0", before, loaded)).toBeNull();
    // A thing of another scene file under the id, with a name not seen before: not the pick either.
    const room = [{ id: "e26.0", name: "hero", file: "room2.toml" }];
    expect(pickKept("e26.0", room, [{ id: "e26.0", name: "title", file: "common.toml" }])).toBeNull();
    // A thing with no name has nothing to be found by.
    const nameless = things(["e9.0", null]);
    expect(pickKept("e9.0", nameless, things(["e9.1", null]))).toBeNull();
  });

  it("follows a thing made again under its name, and stays on one that was given a new name", () => {
    expect(pickKept("e2.0", before, things(["e1.0", "ground"], ["e2.1", "hero"]))).toBe("e2.1");
    expect(pickKept("e2.0", before, things(["e1.0", "ground"], ["e2.0", "knight"], ["e3.0", "plate"]))).toBe("e2.0");
  });
});
