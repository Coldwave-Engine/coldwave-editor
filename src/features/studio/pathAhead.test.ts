import { beforeEach, describe, expect, it } from "vitest";
import { heroOf, pointsOf } from "./pathAhead";
import { onPicture } from "./PathAheadView";
import { useStudio } from "./store";

describe("the path ahead", () => {
  beforeEach(() => useStudio.setState({ entities: [], selection: null }));

  it("pairs the engine's x and y step by step, leaving out a step where either is missing", () => {
    const xs = [
      { step: 0, value: 1 },
      { step: 1, value: 2 },
      { step: 2, value: null },
    ];
    const ys = [
      { step: 0, value: 10 },
      { step: 1, value: 20 },
      { step: 2, value: 30 },
    ];
    expect(pointsOf(xs, ys)).toEqual([
      { x: 1, y: 10 },
      { x: 2, y: 20 },
    ]);
  });

  it("follows the picked thing, else one named as a hero is", () => {
    useStudio.setState({
      entities: [
        { id: "e1", name: "ground" },
        { id: "e2", name: "Player" },
      ] as never,
    });
    expect(heroOf()).toBe("Player");
    useStudio.setState({ selection: "e1" });
    expect(heroOf()).toBe("ground");
  });

  it("places a world point on the picture as the camera shows it, y up", () => {
    const frame = { width: 200, height: 100 };
    expect(onPicture({ x: 50, y: 25 }, null, frame)).toEqual({ x: 25, y: 75 });
    expect(onPicture({ x: 10, y: 5 }, { x: 10, y: 5, zoom: 2 }, frame)).toEqual({ x: 50, y: 50 });
  });
});
