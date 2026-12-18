import { beforeEach, describe, expect, it, vi } from "vitest";

const door = vi.hoisted(() => ({
  readUiTree: vi.fn(),
  focusUi: vi.fn(),
  engineLacks: (e: unknown) => /^E0412\b/.test((e as { message?: string })?.message ?? ""),
}));
vi.mock("./door", () => door);
vi.mock("@/platform/ipc", () => ({
  call: async (got: Promise<unknown>) => got,
  commands: { engineWindowSize: async () => ({ width: 960, height: 540, written: true }) },
}));

import type { UiNode } from "./door";
import type { Row } from "./groups";
import { useStudio } from "./store";
import {
  arranged,
  boxOn,
  giveFocus,
  hasFocus,
  isModal,
  mayFocus,
  nodeStates,
  refreshUi,
  useUi,
  withoutNodes,
} from "./uiTree";

const node = (entity: string, name: string | null, parent: string | null, more: Partial<UiNode> = {}): UiNode => ({
  entity,
  name,
  parent,
  kind: "box",
  x: 480,
  y: 270,
  w: 272,
  h: 204,
  shown: true,
  off: false,
  locked: false,
  text: null,
  value: null,
  ...more,
});

/** A pause menu as the pinned engine lists one: by id, a child before the node it is in. */
const NODES = [
  node("e0.0", "again", "e10.0", { kind: "button", y: 246, w: 240, h: 36 }),
  node("e1.0", "again_text", "e0.0", { text: "RESTART ROOM", y: 247, w: 142, h: 16 }),
  node("e10.0", "pause", null),
  node("e14.0", "quit", "e10.0", { kind: "button", y: 202, w: 240, h: 36, off: true }),
  node("e16.0", "resume", "e10.0", { kind: "button", y: 290, w: 240, h: 36 }),
  node("e20.0", null, null, { shown: false, locked: true }),
];

beforeEach(() => {
  door.readUiTree.mockReset();
  door.focusUi.mockReset();
  useUi.setState({ of: null, tree: null, lacks: false, frame: null, shown: false });
  useStudio.setState({ project: "/games/first/game.toml", phase: "ready" });
});

describe("the game's interface", () => {
  it("reads as a tree: each node, then the nodes in it, in the engine's order", () => {
    expect(arranged(NODES).map((row) => [row.node.name ?? row.node.entity, row.depth, row.holds])).toEqual([
      ["pause", 0, true],
      ["again", 1, true],
      ["again_text", 2, false],
      ["quit", 1, false],
      ["resume", 1, false],
      ["e20.0", 0, false],
    ]);
    // A shut node keeps what is in it out; a node whose parent is not listed stands at the top.
    expect(arranged(NODES, new Set(["e0.0"])).map((row) => row.node.name)).not.toContain("again_text");
    expect(arranged([node("e1.0", "lost", "e99.0")])[0]!.depth).toBe(0);
  });

  it("says which node has the focus, which is modal, which can take the focus and how each stands", () => {
    const tree = { focus: "resume", modal: "pause" };
    expect(NODES.filter((n) => hasFocus(tree, n)).map((n) => n.name)).toEqual(["resume"]);
    expect(NODES.filter((n) => isModal(tree, n)).map((n) => n.name)).toEqual(["pause"]);
    // The engine names a node with no name by its id.
    expect(hasFocus({ focus: "e20.0" }, NODES[5]!)).toBe(true);
    expect(hasFocus({ focus: null }, NODES[0]!)).toBe(false);
    expect(NODES.filter(mayFocus).map((n) => n.name)).toEqual(["again", "resume"]);
    expect(nodeStates(NODES[3]!)).toEqual(["off"]);
    expect(nodeStates(NODES[5]!)).toEqual(["hidden", "locked"]);
    expect(nodeStates(NODES[0]!)).toEqual([]);
  });

  it("places a node's box on the picture from its middle and size, y up", () => {
    const frame = { width: 960, height: 540 };
    // The picture is the player's frame at half its size.
    expect(boxOn(NODES[4]!, frame, { left: 0, top: 0, width: 480, height: 270 })).toEqual({
      x: 180,
      y: 116,
      w: 120,
      h: 18,
    });
    // The frame is a part of a wider picture.
    expect(boxOn(NODES[2]!, frame, { left: 100, top: 50, width: 960, height: 540 })).toEqual({
      x: 444,
      y: 218,
      w: 272,
      h: 204,
    });
  });

  it("leaves the nodes out of the list of things, which lists them as the interface", () => {
    const rows: Row[] = [
      { kind: "thing", id: "e2.0", label: "camera" },
      { kind: "thing", id: "e10.0", label: "pause" },
      {
        kind: "group",
        key: "drawn:Rect",
        label: "Rectangles",
        members: [
          { id: "e0.0", label: "again" },
          { id: "e3.0", label: "foot" },
        ],
      },
      { kind: "group", key: "name:quit", label: "Quits", members: [{ id: "e14.0", label: "quit" }] },
    ];
    const left = withoutNodes(rows, NODES);
    expect(left.map((row) => (row.kind === "thing" ? row.id : row.members.map((m) => m.id)))).toEqual([
      "e2.0",
      ["e3.0"],
    ]);
    expect(withoutNodes(rows, [])).toEqual(rows);
  });

  it("is read through the door, with the frame it is laid out in", async () => {
    door.readUiTree.mockResolvedValue({ step: 5, focus: "resume", modal: "pause", nodes: NODES });
    await refreshUi();
    expect(useUi.getState().tree?.nodes.length).toBe(6);
    expect(useUi.getState().frame).toEqual({ width: 960, height: 540 });
    // A game with no interface: no nodes, and the frame is not asked for.
    useUi.setState({ frame: null, of: null });
    door.readUiTree.mockResolvedValue({ step: 5, focus: null, modal: null, nodes: [] });
    await refreshUi();
    expect(useUi.getState().tree?.nodes).toEqual([]);
    expect(useUi.getState().frame).toBeNull();
    // An engine from before the command: said so, and nothing is listed.
    door.readUiTree.mockRejectedValue({ message: 'E0412: there is no command or method named "ui.tree".' });
    await refreshUi();
    expect([useUi.getState().tree, useUi.getState().lacks]).toEqual([null, true]);
    // An answer that is no tree is none.
    door.readUiTree.mockResolvedValue({});
    await refreshUi();
    expect([useUi.getState().tree, useUi.getState().lacks]).toEqual([null, false]);
  });

  it("gives a node the focus and keeps where the engine says the focus is", async () => {
    door.readUiTree.mockResolvedValue({ step: 5, focus: "resume", modal: "pause", nodes: NODES });
    await refreshUi();
    door.focusUi.mockResolvedValue({ step: 5, focus: "again" });
    // The tree read again after it says the same.
    door.readUiTree.mockResolvedValue({ step: 5, focus: "again", modal: "pause", nodes: NODES });
    expect(await giveFocus("e0.0")).toEqual({ focus: "again" });
    expect(door.focusUi).toHaveBeenCalledWith("e0.0");
    expect(useUi.getState().tree?.focus).toBe("again");
    // A node that cannot have it: the focus is where it was.
    door.focusUi.mockResolvedValue({ step: 5, focus: "again" });
    expect(await giveFocus("e14.0")).toEqual({ focus: "again" });
    // No such thing: the engine's words.
    door.focusUi.mockRejectedValue({ message: 'E0414: no living entity has the id or scene name "nobody" at step 5.' });
    expect(await giveFocus("nobody")).toEqual({
      refused: 'E0414: no living entity has the id or scene name "nobody" at step 5.',
    });
  });
});
