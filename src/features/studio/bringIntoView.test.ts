import { describe, expect, it } from "vitest";
import { eyeOn } from "./bringIntoView";
import { aheadOf, type Eye } from "./ownEye";

const LEVEL: Eye = { at: [0, 2, 10], turn: [0, 0, 0, 1], fov: 40 };

describe("a thing picked from a list is brought into view", () => {
  it("turns nothing and stands as far off as the eye was, with the thing straight ahead", () => {
    const eye = eyeOn(LEVEL, [6, 0, -4]);
    expect(eye.turn).toEqual(LEVEL.turn);
    const ahead = aheadOf(eye);
    const to = [6 - eye.at[0], 0 - eye.at[1], -4 - eye.at[2]];
    const far = Math.hypot(...to);
    // The thing is on the line the eye looks along.
    for (let i = 0; i < 3; i++) expect(to[i]! / far).toBeCloseTo(ahead[i]!, 6);
    expect(far).toBeCloseTo(Math.hypot(6, 2, 14), 6);
  });

  it("stands eight metres off a thing that was too near or too far", () => {
    for (const place of [
      [0, 2, 9.5],
      [0, 2, -200],
    ] as [number, number, number][]) {
      const eye = eyeOn(LEVEL, place);
      expect(Math.hypot(place[0] - eye.at[0], place[1] - eye.at[1], place[2] - eye.at[2])).toBeCloseTo(8, 6);
    }
  });
});
