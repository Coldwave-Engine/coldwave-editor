// @vitest-environment jsdom
/**
 * The Things tree of a game of many named things draws only its lines in view: ten thousand or
 * a hundred thousand open under one kind put the same few rows in the page, scrolled to its end
 * the last thing is a row, and a thing picked far down is brought into view. A pick draws the
 * two rows it changes, and the column drawn again around the list draws none of its rows.
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/platform/actions", () => ({ executeAction: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
// Each row draws one mark: the marks drawn count the rows drawn.
const drawn = vi.hoisted(() => ({ marks: 0 }));
vi.mock("@/ui/kit/Icon", async (real) => {
  const kit = await real<typeof import("@/ui/kit/Icon")>();
  return {
    ...kit,
    Icon: (props: Parameters<typeof kit.Icon>[0]) => {
      drawn.marks++;
      return kit.Icon(props);
    },
  };
});

import { useStudio } from "./store";
import { useSurface } from "./surface";
import { ThingsList } from "./ThingsList";

/** The view of the list: 600 pixels tall (the setup's), its lines rows of 22, and what is in it scrolled with it. */
beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const list = this.closest<HTMLElement>('[role="listbox"]');
    const top = list && list !== this ? -list.scrollTop : 0;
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

/** Named things whose names end in letters: no series folds them, each is a row of its own. */
function game(count: number) {
  const name = (i: number) =>
    `th_${i
      .toString(26)
      .padStart(4, "0")
      .replace(/\d/g, (d) => "qrstuvwxyz"[Number(d)]!)}`;
  const things = Array.from({ length: count }, (_, i) => ({ id: `e${i}`, name: name(i) }));
  useStudio.setState({
    entities: things,
    hints: {},
    images: {},
    places: {},
    cameras: [],
    scene: "demo.toml",
    selection: null,
  });
  useSurface.setState({ expanded: new Set(["kind:Sprite"]) });
  return { things, kinds: new Map<string, string | undefined>(things.map((t) => [t.id, "Sprite"])) };
}

for (const count of [10_000, 100_000])
  it(`puts the rows in view of ${count.toLocaleString("en")} things in the page, never all of them`, () => {
    const { things, kinds } = game(count);
    const view = render(<ThingsList docked kinds={kinds} />);
    const rows = () => view.container.querySelectorAll("[data-thing]");
    // 600 pixels of rows of 22, and 320 more below them: about forty.
    expect(rows().length).toBeGreaterThan(20);
    expect(rows().length).toBeLessThan(60);
    // The room for the rest is kept: the list is as tall as all its rows.
    const list = view.getByRole("listbox");
    Object.defineProperty(list, "scrollHeight", { configurable: true, get: () => 22 * (count + 1) });
    // Scrolled to its end, the last thing is a row, and still only a few are.
    act(() => {
      list.scrollTop = 22 * (count + 1) - 600;
      list.dispatchEvent(new Event("scroll"));
    });
    expect(rows().length).toBeLessThan(60);
    expect(rows()[rows().length - 1]!.getAttribute("data-thing")).toBe(things.at(-1)!.id);
    // A thing picked far up is brought into view.
    act(() => useStudio.setState({ selection: things[5]!.id }));
    expect([...rows()].map((r) => r.getAttribute("data-thing"))).toContain(things[5]!.id);
  });

it("draws again only the rows a pick changes, and none when the list is drawn again with the same things", () => {
  const { things, kinds } = game(10_000);
  const right = () => null;
  const view = render(<ThingsList docked kinds={kinds} right={right} />);
  act(() => useStudio.setState({ selection: things[3]!.id }));
  drawn.marks = 0;
  act(() => useStudio.setState({ selection: things[4]!.id }));
  // The row that was picked and the row picked now, and the list's own four marks above its
  // rows (the scene's row, the Find field, the kind's chevron and its mark): six of 10,000.
  expect(drawn.marks).toBe(6);
  drawn.marks = 0;
  // The column around it drawn again, with the same things and the same functions: no row.
  view.rerender(<ThingsList docked kinds={kinds} right={right} />);
  act(() => useStudio.setState({ fps: 59 }));
  expect(drawn.marks).toBe(0);
});
