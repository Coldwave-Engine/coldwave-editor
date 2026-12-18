/**
 * A pick's outline and handles ask the engine where the picked things are drawn, and for those
 * things alone: the whole picture's answer is as long as the world is large (100,001 things held
 * the engine 5.6 to 5.9 s in the app, round eleven), one thing's costs what that thing draws.
 * Asked so, it does not wait for the list being read. An engine that cannot be asked for named
 * things says null, and the whole picture is asked once the list is read, as before. Counted, not timed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({
  /** Every command asked, with its arguments. */
  calls: [] as [string, ...unknown[]][],
  /** Whether the engine answers for named things alone (`frame.in`'s `entities`). */
  named: true,
  boxes: [
    { entity: "e1.0", x: 0, y: 0, w: 960, h: 540, fills: true, kind: "Sprite", layer: 0 },
    { entity: "e7.0", x: 100, y: 200, w: 30, h: 40, fills: false, kind: "Rect", layer: 1 },
  ],
}));

vi.mock("@/platform/ipc", () => ({
  isTauri: () => true,
  onIdeEvent: () => () => {},
  call: async (run: unknown) => run,
  commands: new Proxy(
    {},
    {
      get:
        (_, name: string) =>
        async (...args: unknown[]) => {
          engine.calls.push([name, ...args]);
          if (name !== "engineBoxes") return name === "engineEntity" ? [] : null;
          const of = args[5] as string[] | null;
          if (!of) return engine.boxes;
          return engine.named ? engine.boxes.filter((b) => of.includes(b.entity)) : null;
        },
    },
  ),
}));
vi.mock("@/workbench/notificationStore", () => ({ notify: vi.fn() }));
vi.mock("@/editor/api", () => ({ onEditorEvent: () => () => {} }));

const { selectEntity, useStudio } = await import("./store");
const { listSoon } = await import("./listPages");

/** Lets every promise that can settle now settle. */
const settled = () => new Promise((done) => setTimeout(done, 0));
const asks = () => engine.calls.filter(([name]) => name === "engineBoxes").map((c) => c.slice(1));

beforeEach(() => {
  engine.calls.length = 0;
  useStudio.setState({
    phase: "ready",
    picture: { width: 960, height: 540 },
    selection: null,
    also: [],
    boxes: [],
  } as never);
});

describe("a pick's outline", () => {
  it("asks the engine for the picked thing alone, at once while the list is read, and never the whole picture", async () => {
    engine.named = true;
    const read = listSoon();
    selectEntity("e7.0");
    await settled();
    expect(asks()).toEqual([[0, 0, 960, 540, null, ["e7.0"]]]);
    expect(useStudio.getState().boxes).toEqual([
      { id: "e7.0", x: 115, y: 320, w: 30, h: 40, fills: false, kind: "Rect", layer: 1 },
    ]);
    read();
    await settled();
    expect(asks()).toHaveLength(1);
  });

  it("asks the whole picture once the list is read from an engine that cannot be asked for named things", async () => {
    engine.named = false;
    const read = listSoon();
    selectEntity("e7.0");
    await settled();
    expect(asks()).toEqual([[0, 0, 960, 540, null, ["e7.0"]]]);
    read();
    await settled();
    expect(asks()).toEqual([
      [0, 0, 960, 540, null, ["e7.0"]],
      [0, 0, 960, 540, null, null],
    ]);
    expect(useStudio.getState().boxes.map((b) => b.id)).toEqual(["e7.0"]);
  });
});
