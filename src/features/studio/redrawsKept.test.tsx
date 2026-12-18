// @vitest-environment jsdom
/**
 * What follows the picked thing draws again only when what it shows changed: a read of the
 * boxes that moved nothing keeps the list, an outline worked out again keeps its identity, and
 * a 3D game's handles, while they are off (the game playing), are not there to read the
 * thing's values or each picture's camera. Counted.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createRef, Profiler } from "react";
import { act, cleanup, render } from "@testing-library/react";
import type { EngineComponent, EngineComponentValues, EngineFrame } from "@/platform/ipc";
import fixture from "../../../e2e/fixtures/studio/arm-3d-r556.json";
import { offerFrame, resetFeed } from "./frames";
import { useTool } from "./handles";
import { PictureAxes } from "./PictureAxes";
import { PictureInterface } from "./PictureInterface";
import { CompareGhosts } from "./CompareGhosts";
import { useSameData } from "./settled";
import { sharedBoxes } from "./sharedValues";
import { useStudio } from "./store";

afterEach(() => {
  cleanup();
  resetFeed();
  useStudio.setState({ boxes: [], values: [], selection: null, playing: false, components: [] });
});

const box = (id: string, x: number) => ({ id, x, y: 2, w: 10, h: 10 });

describe("the picked thing followed by what it shows", () => {
  it("keeps the boxes read again when none moved, and each box that did not move", () => {
    const held = [box("e1", 1), box("e2", 5)];
    expect(sharedBoxes(held, [box("e1", 1), box("e2", 5)])).toBe(held);
    const moved = sharedBoxes(held, [box("e1", 1), box("e2", 6)]);
    expect(moved).not.toBe(held);
    expect(moved[0]).toBe(held[0]);
    expect(moved[1]).toEqual(box("e2", 6));
  });

  it("draws an outline again only when the box under it moved, however often the boxes are read", () => {
    let drawn = 0;
    function Outline() {
      drawn++;
      useStudio(useSameData((s) => s.boxes.map((b) => ({ left: b.x, top: b.y }))));
      return null;
    }
    useStudio.setState({ boxes: [box("e1", 1)] });
    render(<Outline />);
    // Thirty reads of a thing standing still, each a new list of new boxes.
    for (let i = 0; i < 30; i++) act(() => useStudio.setState({ boxes: [box("e1", 1)] }));
    expect(drawn).toBe(1);
    act(() => useStudio.setState({ boxes: [box("e1", 2)] }));
    expect(drawn).toBe(2);
  });

  it("leaves a 3D game's move handles out while it plays: its values and pictures draw nothing", () => {
    const values = (x: number): EngineComponentValues[] =>
      [
        { component: "Transform", fields: [{ name: "x", value: { kind: "number", value: x } }] },
      ] as unknown as EngineComponentValues[];
    useTool.setState({ tool: "move" });
    useStudio.setState({
      components: fixture.components as EngineComponent[],
      selection: "e1",
      also: [],
      playing: true,
      values: values(0),
    });
    let drawn = 0;
    const { container } = render(
      <Profiler id="axes" onRender={() => drawn++}>
        <PictureAxes stage={createRef<HTMLDivElement>()} pic={createRef<HTMLDivElement>()} onDrag={() => {}} />
      </Profiler>,
    );
    const frame = (step: number): EngineFrame =>
      ({
        step,
        width: 4,
        height: 2,
        png: "",
        ms: 1,
        sentAt: Date.now(),
        view: null,
        viewProjection: Array.from({ length: 16 }, (_, i) => i + step),
        wound: null,
        keptTo: null,
        keyframes: null,
        took: null,
      }) as EngineFrame;
    for (let step = 1; step <= 30; step++)
      act(() => {
        offerFrame(frame(step));
        useStudio.setState({ values: values(step) });
      });
    // Drawn once, when it came: not with each of the thirty pictures and reads of the values.
    expect(drawn).toBe(1);
    expect(container.innerHTML).toBe("");
  });

  it("leaves the interface overlay and the comparison's ghosts out while there is nothing of them to show", () => {
    useStudio.setState({ components: fixture.components as EngineComponent[], selection: "e1", playing: true });
    let drawn = 0;
    const refs = { stage: createRef<HTMLDivElement>(), pic: createRef<HTMLDivElement>() };
    const { container } = render(
      <Profiler id="over" onRender={() => drawn++}>
        <PictureInterface {...refs} />
        <CompareGhosts {...refs} />
      </Profiler>,
    );
    for (let step = 1; step <= 30; step++) act(() => offerFrame(frameAt(step)));
    expect(drawn).toBe(1);
    expect(container.innerHTML).toBe("");
  });
});

function frameAt(step: number): EngineFrame {
  return {
    step,
    width: 4,
    height: 2,
    png: "",
    ms: 1,
    sentAt: Date.now(),
    view: { x: step, y: 0, zoom: 1 },
    viewProjection: Array.from({ length: 16 }, (_, i) => i + step),
    wound: null,
    keptTo: null,
    keyframes: null,
    took: null,
  } as unknown as EngineFrame;
}
