// @vitest-environment jsdom
/**
 * A layer of ten thousand things in Layers draws only the rows in view, through the same
 * windowing as Things and Assets (`listWindow.ts`); scrolled to its end, the last thing is a
 * row; a thing picked far down is brought into view and drawn.
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WindowedRows } from "./WindowedRows";

/** Rows of 22; the box's own content scrolled with it, as a laid-out page has it. */
beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const box = this.closest<HTMLElement>("[data-rows]");
    const top = box && box !== this ? -box.scrollTop : 0;
    return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) };
  });
  const tall = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")!.get!;
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.dataset.line === undefined ? tall.call(this) : 22;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const things = Array.from({ length: 10_000 }, (_, i) => ({ id: `e${i}.0` }));

function Rows({ picked = -1 }: { picked?: number }) {
  return (
    <WindowedRows items={things} rowHeight={22} most={16} picked={picked} name="layer:0">
      {(thing) => <button data-thing={thing.id}>{thing.id}</button>}
    </WindowedRows>
  );
}

it("draws the rows in view of ten thousand, and the last one once scrolled to the end", () => {
  const view = render(<Rows />);
  const rows = () => view.container.querySelectorAll("[data-thing]");
  // A view not laid out yet is taken as a tall one's: tens of rows, never ten thousand.
  expect(rows().length).toBeGreaterThan(10);
  expect(rows().length).toBeLessThan(100);
  const box = view.container.querySelector<HTMLElement>("[data-rows]")!;
  act(() => {
    box.scrollTop = 22 * 10_000 - 352;
    box.dispatchEvent(new Event("scroll"));
  });
  expect(rows().length).toBeLessThan(100);
  expect(view.container.querySelector('[data-thing="e9999.0"]')).not.toBeNull();
  expect(view.container.querySelector('[data-thing="e0.0"]')).toBeNull();
});

it("brings a thing picked far down into view, and draws it", () => {
  const view = render(<Rows />);
  expect(view.container.querySelector('[data-thing="e7000.0"]')).toBeNull();
  view.rerender(<Rows picked={7000} />);
  const box = view.container.querySelector<HTMLElement>("[data-rows]")!;
  expect(box.scrollTop).toBeGreaterThan(22 * 6900);
  expect(view.container.querySelector('[data-thing="e7000.0"]')).not.toBeNull();
  expect(view.container.querySelectorAll("[data-thing]").length).toBeLessThan(100);
});

it("keeps the rows in view where they are when rows come above them, as pages of a list arrive", () => {
  const many = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: `e${from + i}.0` }));
  const draw = (items: { id: string }[]) => (
    <WindowedRows items={items} rowHeight={22} most={16} name="layer:0">
      {(thing) => <button data-thing={thing.id}>{thing.id}</button>}
    </WindowedRows>
  );
  const view = render(draw(many(0, 1_000)));
  const box = view.container.querySelector<HTMLElement>("[data-rows]")!;
  act(() => {
    box.scrollTop = 22 * 500;
    box.dispatchEvent(new Event("scroll"));
  });
  // A hundred rows come above the one at the view's top: it is scrolled down by as much.
  view.rerender(draw([...many(5_000, 100), ...many(0, 1_000)]));
  expect(box.scrollTop).toBe(22 * 600);
  expect(view.container.querySelector('[data-thing="e500.0"]')).not.toBeNull();
  // A scroll of one's own is not undone.
  act(() => {
    box.scrollTop = 22 * 10;
    box.dispatchEvent(new Event("scroll"));
  });
  expect(box.scrollTop).toBe(22 * 10);
});
