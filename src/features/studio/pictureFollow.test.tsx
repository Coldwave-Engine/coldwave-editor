// @vitest-environment jsdom
/**
 * The picture's toolbar asks only whether the picture carries a camera (useBlind), so a 3D
 * game whose camera moves with every picture does not draw it again with each one. Counted.
 */
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import type { EngineComponent, EngineFrame } from "@/platform/ipc";
import fixture from "../../../e2e/fixtures/studio/arm-3d-r556.json";
import { offerFrame, resetFeed } from "./frames";
import { useBlind } from "./PictureCars";
import { useStudio } from "./store";

const picture = (step: number, matrix: number[] | null): EngineFrame => ({
  step,
  width: 4,
  height: 2,
  png: "",
  ms: 1,
  sentAt: Date.now(),
  view: null,
  viewProjection: matrix,
  wound: null,
  keptTo: null,
  keyframes: null,
  took: null,
});

afterEach(() => {
  cleanup();
  resetFeed();
});

describe("a 3D game's moving camera", () => {
  it("draws what asks whether the picture is blind once, not with every picture", () => {
    useStudio.setState({ components: fixture.components as EngineComponent[] });
    let drawn = 0;
    const seen: boolean[] = [];
    function Asks() {
      drawn++;
      seen.push(useBlind());
      return null;
    }
    render(<Asks />);
    for (let step = 1; step <= 30; step++)
      act(() =>
        offerFrame(
          picture(
            step,
            Array.from({ length: 16 }, (_, i) => i + step),
          ),
        ),
      );
    expect(drawn).toBe(1);
    act(() => offerFrame(picture(31, null)));
    expect(seen.at(-1)).toBe(true);
    expect(drawn).toBe(2);
  });
});
