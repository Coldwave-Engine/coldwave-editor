import { describe, expect, it } from "vitest";
import type { Row } from "./groups";
import { byKind, kindOf, openDrawnGroups } from "./kinds";

describe("the tree by kind", () => {
  it("knows a thing's kind from what draws it, else a camera by its part, else unseen", () => {
    expect(kindOf("Sprite", false)).toBe("Sprite");
    expect(kindOf("Tilemap", false)).toBe("Tilemap");
    expect(kindOf("Text", false)).toBe("Text");
    expect(kindOf("Rect", false)).toBe("Rect");
    expect(kindOf(undefined, true)).toBe("Camera");
    expect(kindOf(undefined, false)).toBe("Unseen");
  });

  it("counts a 3D thing the engine says is in the picture, by its mesh or its collider, as a solid", () => {
    expect(kindOf("Mesh", false)).toBe("Solid");
    expect(kindOf("Collider", false)).toBe("Solid");
    // The camera of a 3D game is in no answer of what is drawn.
    expect(kindOf(undefined, true)).toBe("Camera");
  });

  it("orders the kinds, counts like things one each, and leaves out a kind of none", () => {
    const rows: Row[] = [
      { kind: "thing", id: "a", label: "hud" },
      {
        kind: "group",
        key: "coin",
        label: "Coin",
        members: [
          { id: "c1", label: "1" },
          { id: "c2", label: "2" },
        ],
      },
      { kind: "thing", id: "cam", label: "camera" },
      { kind: "thing", id: "map", label: "level" },
    ];
    const kinds: Record<string, ReturnType<typeof kindOf>> = {
      a: "Text",
      c1: "Sprite",
      c2: "Sprite",
      cam: "Camera",
      map: "Tilemap",
    };
    const groups = byKind(rows, (id) => kinds[id]!);
    expect(groups.map((g) => [g.label, g.count])).toEqual([
      ["Pictures", 2],
      ["Tile maps", 1],
      ["Texts", 1],
      ["Cameras", 1],
    ]);
    expect(groups.reduce((sum, g) => sum + g.count, 0)).toBe(5);
  });

  it("opens a group that only says how its things are drawn into its things, nameless ones marked", () => {
    const rows: Row[] = [
      { kind: "group", key: "drawn:Other things", label: "Other things", members: [{ id: "e6", label: "1" }] },
      { kind: "group", key: "part:Ember", label: "Embers", members: [{ id: "e9", label: "1" }] },
    ];
    expect(openDrawnGroups(rows)).toEqual([{ kind: "thing", id: "e6", label: "1", nameless: true }, rows[1]]);
  });

  it("keeps a group of more than a hundred such things a group: its rows are the few in view", () => {
    const members = Array.from({ length: 90_000 }, (_, i) => ({ id: `e${i}`, label: String(i + 1) }));
    const rows: Row[] = [{ kind: "group", key: "drawn:Rectangles", label: "Rectangles", members }];
    expect(openDrawnGroups(rows)).toEqual(rows);
    expect(openDrawnGroups([{ ...rows[0]!, members: members.slice(0, 100) } as Row])).toHaveLength(100);
  });
});
