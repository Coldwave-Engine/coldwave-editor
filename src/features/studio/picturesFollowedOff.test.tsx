// @vitest-environment jsdom
/**
 * The parts over the picture that follow its view or its camera picture by picture (the grid,
 * the snap guide, the bodies, the cars, the colliders) follow nothing while they would show
 * nothing: thirty pictures of a playing 3D game with a moving camera draw none of them again.
 * Counted in the app: five such parts drew nothing again with every picture of a 3D game.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createRef, Profiler } from "react";
import { act, cleanup, render } from "@testing-library/react";
import type { EngineComponent, EngineFrame } from "@/platform/ipc";
import fixture from "../../../e2e/fixtures/studio/arm-3d-r556.json";
import { offerFrame, resetFeed } from "./frames";
import { PictureBodies } from "./PictureBodies";
import { PictureCars } from "./PictureCars";
import { PictureGrid, SnapGuide } from "./PictureGrid";
import { PictureSolids } from "./PictureSolids";
import { useStudio } from "./store";
import { useEye } from "./switches";

afterEach(() => {
  cleanup();
  resetFeed();
  useStudio.setState({ components: [], selection: null, playing: false });
});

const frameAt = (step: number) =>
  ({
    step,
    width: 4,
    height: 2,
    png: "",
    ms: 1,
    sentAt: Date.now(),
    view: { left: -step, right: 10 + step, top: 5, bottom: -5 },
    viewProjection: Array.from({ length: 16 }, (_, i) => i + step),
    wound: null,
    keptTo: null,
    keyframes: null,
    took: null,
  }) as unknown as EngineFrame;

describe("a part over the picture with nothing to show", () => {
  it("follows neither the view nor the camera of a playing game's pictures", () => {
    useStudio.setState({ components: fixture.components as EngineComponent[], selection: "e1", playing: true });
    useEye.setState({ grid: false, bodies: false, guide: null });
    const refs = { stage: createRef<HTMLDivElement>(), pic: createRef<HTMLDivElement>() };
    let drawn = 0;
    const { container } = render(
      <Profiler id="over" onRender={() => drawn++}>
        <PictureGrid {...refs} />
        <SnapGuide {...refs} />
        <PictureBodies {...refs} />
        <PictureCars {...refs} />
        <PictureSolids {...refs} />
      </Profiler>,
    );
    for (let step = 1; step <= 30; step++) act(() => offerFrame(frameAt(step)));
    expect(drawn).toBe(1);
    expect(container.innerHTML).toBe("");
  });
});
