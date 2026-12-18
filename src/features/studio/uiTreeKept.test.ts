/** The interface read again with nothing changed is the tree held: no one is told, nothing is drawn again. */
import { expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: vi.fn() }));

import { useUi } from "./uiTree";

const node = { entity: "e9.0", name: "start", parent: null, kind: "button", x: 1, y: 2, w: 3, h: 4 };
const tree = (text: string) => ({
  step: 0,
  focus: null,
  modal: null,
  nodes: [{ ...node, shown: true, off: false, locked: false, text, value: null }],
});

it("keeps the tree held when the interface read again is the same, and takes a changed one", () => {
  useUi.setState({ of: "/game", tree: tree("Start") });
  const held = useUi.getState().tree;
  let told = 0;
  const off = useUi.subscribe(() => told++);
  useUi.setState({ of: "/game", tree: tree("Start") });
  expect(told).toBe(0);
  expect(useUi.getState().tree).toBe(held);
  useUi.setState({ of: "/game", tree: tree("Go") });
  expect(told).toBe(1);
  expect(useUi.getState().tree?.nodes[0]?.text).toBe("Go");
  off();
});
