import { describe, expect, it } from "vitest";
import { widened } from "./DepthRoom";

const tan = (deg: number) => Math.tan((deg * Math.PI) / 360);

describe("the world round the game's own picture", () => {
  it("is seen from the game's camera, its field of view widened so the game's picture is the middle of the pane", () => {
    const game = {
      at: [4.5, 2.6, 6] as [number, number, number],
      turn: [0, 0, 0, 1] as [number, number, number, number],
      fov: 60,
    };
    // The frame's game view at 1442 × 862: a pane of 852 × 628, the game's picture 452.25 high in it.
    const wide = widened(game, { width: 852, height: 628 }, 452.25);
    expect(wide.at).toEqual(game.at);
    expect(wide.turn).toEqual(game.turn);
    // The pane is as much taller than the game's picture as its view is wider at the same distance.
    expect(tan(wide.fov) / tan(60)).toBeCloseTo(628 / 452.25, 12);
    expect(wide.fov).toBeCloseTo(77.4394, 3);
    // As tall as the pane: the camera's own.
    expect(widened(game, { width: 852, height: 628 }, 628).fov).toBeCloseTo(60, 12);
  });
});
