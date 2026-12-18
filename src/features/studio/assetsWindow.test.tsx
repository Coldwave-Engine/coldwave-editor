// @vitest-environment jsdom
/**
 * The Assets pane of a game of ten thousand pictures draws only the rows of tiles in view, and
 * asks for the pictures of those alone; scrolled to its end, the last picture is a tile.
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/platform/actions", () => ({ executeAction: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: vi.fn() }));
const asked = vi.hoisted(() => ({ pictures: 0 }));
vi.mock("./AssetOpen", async (real) => ({
  ...(await real<typeof import("./AssetOpen")>()),
  // Each picture a tile asks for, counted; none comes.
  picture: vi.fn(() => {
    asked.pictures++;
    return new Promise(() => {});
  }),
}));

import { AssetsPane, type Asset } from "./Assets";
import { useStudio } from "./store";

/** The view: 600 pixels tall (the setup's), a row of tiles 76, what is in it scrolled with it. */
beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const list = this.closest<HTMLElement>('[role="listbox"]');
    const top = list && list !== this ? -list.scrollTop : 0;
    return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) };
  });
  const tall = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")!.get!;
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.dataset.line === undefined ? tall.call(this) : 76;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("draws the rows of tiles in view of ten thousand pictures, and asks for their pictures alone", () => {
  useStudio.setState({ project: "/games/big/game.toml" });
  const assets: Asset[] = Array.from({ length: 10_000 }, (_, i) => ({
    path: `art/tile_${i}.png`,
    name: `tile_${i}.png`,
    kind: "picture",
  }));
  const view = render(<AssetsPane assets={assets} />);
  const tiles = () => view.container.querySelectorAll("[data-asset]");
  // 600 pixels of rows of 76 and 320 more: about thirteen rows of four.
  expect(tiles().length).toBeGreaterThan(20);
  expect(tiles().length).toBeLessThan(80);
  // The first draw, before the view is measured, is of a tall view's rows: still never all.
  expect(asked.pictures).toBeLessThan(100);
  const list = view.getByRole("listbox", { name: "Assets" });
  act(() => {
    list.scrollTop = 76 * 2500 - 600;
    list.dispatchEvent(new Event("scroll"));
  });
  expect(tiles().length).toBeLessThan(80);
  expect(tiles()[tiles().length - 1]!.getAttribute("data-asset")).toBe("art/tile_9999.png");
});
