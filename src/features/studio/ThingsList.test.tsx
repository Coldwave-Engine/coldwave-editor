// @vitest-environment jsdom
/** The Things tree by kind: a named camera under Cameras, a lone nameless thing called by its kind, an agent's hand on a shut kind. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/platform/actions", () => ({ executeAction: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));

import { useStudio } from "./store";
import { ThingsList } from "./ThingsList";

afterEach(cleanup);
// The setup gives every element 600 pixels; a line of the tree is a row of 22 (listWindow.ts draws those in view).
beforeEach(() => {
  const tall = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")!.get!;
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.dataset.line === undefined ? tall.call(this) : 22;
  });
});
afterEach(() => vi.restoreAllMocks());

it("groups by kind, a camera by the engine's list, and a shut kind says whose hand is inside it", () => {
  const sprites = "abcdefghijk".split("").map((c, i) => ({ id: `s${i}`, name: `sprite_${c}` }));
  useStudio.setState({
    entities: [...sprites, { id: "cam", name: "view" }, { id: "nil", name: null }],
    hints: { nil: ["Transform"] },
    images: {},
    places: {},
    cameras: ["cam"],
    scene: "demo.toml",
    selection: null,
  });
  const kinds = new Map<string, string | undefined>(sprites.map((s) => [s.id, "Sprite"]));
  render(<ThingsList docked kinds={kinds} handOf={(id) => (id === "s3" ? { agent: "Claude", tone: "blu" } : null)} />);
  const options = screen.getAllByRole("option").map((o) => o.textContent);
  expect(options).toEqual(["PicturesClaude11", "view", "Unseen"]);
  expect(screen.getByText("Claude").dataset.tone).toBe("blu");
});
