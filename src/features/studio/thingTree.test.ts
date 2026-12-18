import { describe, expect, it, vi } from "vitest";

vi.mock("@/platform/actions", () => ({ executeAction: vi.fn() }));
vi.mock("@/ui", () => ({ showContextMenu: vi.fn() }));

import type { Row } from "./groups";
import { nestByParent, writtenAt } from "./thingTree";

/** As the engine lists them: a car with two wheels and a light on one wheel, coins in a row, one coin with a glow. */
const THINGS = [
  { id: "e1.0", name: "car", parent: null, file: "demo.toml", line: 4 },
  { id: "e2.0", name: "wheel_front", parent: "car", file: "demo.toml", line: 10 },
  { id: "e3.0", name: "wheel_back", parent: "car", file: "demo.toml", line: 16 },
  { id: "e4.0", name: "lamp", parent: "wheel_front", file: "demo.toml", line: 22 },
  { id: "e5.0", name: "coin_1", parent: null, file: "demo.toml", line: 28 },
  { id: "e6.0", name: "coin_2", parent: null, file: "demo.toml", line: 32 },
  { id: "e7.0", name: "glow", parent: "coin_1", file: "demo.toml", line: 36 },
  { id: "e8.0", name: null, parent: "car", file: null, line: null },
  { id: "e9.0", name: "ghost", parent: "nobody" },
];

const ROWS: Row[] = [
  { kind: "thing", id: "e1.0", label: "car" },
  {
    kind: "group",
    key: "name:wheel",
    label: "Wheels",
    members: [
      { id: "e2.0", label: "front" },
      { id: "e3.0", label: "back" },
    ],
  },
  { kind: "thing", id: "e4.0", label: "lamp" },
  {
    kind: "group",
    key: "name:coin",
    label: "Coins",
    members: [
      { id: "e5.0", label: "1" },
      { id: "e6.0", label: "2" },
    ],
  },
  { kind: "thing", id: "e7.0", label: "glow" },
  { kind: "thing", id: "e8.0", label: "Sparks" },
  { kind: "thing", id: "e9.0", label: "ghost" },
];

describe("the things under their parents", () => {
  it("lists a thing under its parent's row, and a thing under that one under it", () => {
    const { rows, under } = nestByParent(ROWS, THINGS);
    // The wheels leave their group for the car's row; the lamp is under the front wheel.
    expect(under.get("e1.0")).toEqual([
      { id: "e2.0", label: "wheel_front" },
      { id: "e3.0", label: "wheel_back" },
      { id: "e8.0", label: "Sparks" },
    ]);
    expect(under.get("e2.0")).toEqual([{ id: "e4.0", label: "lamp" }]);
    // A parent that is one of a group has no row of its own: its child stays where it is.
    expect(under.has("e5.0")).toBe(false);
    // And so does a thing whose parent is not listed.
    expect(rows.map((row) => (row.kind === "thing" ? row.id : row.key))).toEqual(["e1.0", "name:coin", "e7.0", "e9.0"]);
  });

  it("lists no thing under a parent of more things than its row can open onto: they keep their rows", () => {
    const things = [
      { id: "p", name: "street", parent: null },
      ...Array.from({ length: 20_000 }, (_, i) => ({ id: `c${i}`, name: null, parent: "street" })),
      { id: "q", name: "car", parent: null },
      { id: "w", name: "wheel", parent: "car" },
    ];
    const rows: Row[] = [
      { kind: "thing", id: "p", label: "street" },
      {
        kind: "group",
        key: "part:Lamp",
        label: "Lamps",
        members: things.slice(1, 20_001).map((t, i) => ({ id: t.id, label: String(i + 1) })),
      },
      { kind: "thing", id: "q", label: "car" },
      { kind: "thing", id: "w", label: "wheel" },
    ];
    const nested = nestByParent(rows, things);
    // Twenty thousand lamps stay a group with a count; the wheel is under its car.
    expect(nested.under.get("p")).toBeUndefined();
    expect(nested.rows[1]).toBe(rows[1]);
    expect(nested.under.get("q")).toEqual([{ id: "w", label: "wheel" }]);
    expect(nested.rows.map((row) => (row.kind === "thing" ? row.id : row.key))).toEqual(["p", "part:Lamp", "q"]);
  });

  it("changes nothing where no thing has a parent, and is not caught by things under each other", () => {
    const flat = THINGS.map((thing) => ({ ...thing, parent: null }));
    expect(nestByParent(ROWS, flat)).toEqual({ rows: ROWS, under: new Map() });
    const ring = [
      { id: "a", name: "a", parent: "b" },
      { id: "b", name: "b", parent: "a" },
    ];
    const rows: Row[] = [
      { kind: "thing", id: "a", label: "a" },
      { kind: "thing", id: "b", label: "b" },
    ];
    const nested = nestByParent(rows, ring);
    // One of the ring keeps its row and the other is under it: every thing is listed once.
    expect(nested.rows).toEqual([{ kind: "thing", id: "b", label: "b" }]);
    expect(nested.under).toEqual(new Map([["b", [{ id: "a", label: "a" }]]]));
  });

  it("says where a thing is written, and nothing for one a script made", () => {
    expect(writtenAt(THINGS[1])).toEqual({ file: "demo.toml", line: 10 });
    expect(writtenAt(THINGS[7])).toBeNull();
    expect(writtenAt(THINGS[8])).toBeNull();
    expect(writtenAt(undefined)).toBeNull();
  });
});
