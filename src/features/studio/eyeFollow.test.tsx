// @vitest-environment jsdom
/**
 * What is drawn over a 3D game's picture follows the picture only where it changes what it
 * shows: the world's axes (PictureEye) are drawn again when the camera turns, not with each
 * picture of a camera that moves without turning (one following a player, 25 pictures a
 * second in the app); the camera's frame (PictureCamera), which a 3D game never draws, is not
 * drawn again at all.
 */
import { act, cleanup, render } from "@testing-library/react";
import { Profiler, createRef } from "react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: vi.fn() }));
const pictures = vi.hoisted(() => ({
  listeners: new Set<(shown: { matrix: readonly number[] | null }) => void>(),
  last: null as { matrix: readonly number[] | null } | null,
}));
vi.mock("./frames", async (real) => ({
  ...(await real<typeof import("./frames")>()),
  lastShown: () => pictures.last,
  onShown: (listener: (shown: { matrix: readonly number[] | null }) => void) => {
    pictures.listeners.add(listener);
    return () => pictures.listeners.delete(listener);
  },
}));
vi.mock("./Rulers", async (real) => ({
  ...(await real<typeof import("./Rulers")>()),
  usePlaced: () => ({ left: 0, top: 0, width: 400, height: 300 }),
}));

import { PictureCamera } from "./PictureCamera";
import { PictureEye } from "./PictureEye";
import { useStudio } from "./store";

afterEach(cleanup);

/** Column-major 4 by 4 matrices, multiplied: `a` after `b`. */
const times = (a: number[], b: number[]) =>
  Array.from({ length: 16 }, (_, i) =>
    [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + (i % 4)]! * b[(i >> 2) * 4 + k]!, 0),
  );

/** A camera's view and projection: at `x` along the world's x, five back, turned round y by `turn`. */
function camera(x: number, turn: number): number[] {
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const f = 1 / Math.tan(Math.PI / 6);
  const [near, far] = [0.1, 100];
  const projection = [
    f / (4 / 3),
    0,
    0,
    0,
    0,
    f,
    0,
    0,
    0,
    0,
    (far + near) / (near - far),
    -1,
    0,
    0,
    (2 * far * near) / (near - far),
    0,
  ];
  const turned = [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
  const moved = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, 0, -5, 1];
  return times(projection, times(turned, moved));
}

const show = (matrix: number[]) =>
  act(() => {
    pictures.last = { matrix };
    for (const listener of pictures.listeners) listener(pictures.last);
  });

it("draws the axes again when the camera turns, not when it only moves, and the camera's frame never", () => {
  useStudio.setState({
    components: [{ name: "Transform", fields: [{ name: "z" }] }] as never,
    playing: true,
  });
  pictures.last = { matrix: camera(0, 0.3) };
  const drawn: Record<string, number> = {};
  const count = (id: string) => () => void (drawn[id] = (drawn[id] ?? 0) + 1);
  const [stage, pic] = [createRef<HTMLDivElement>(), createRef<HTMLDivElement>()];
  const view = render(
    <>
      <Profiler id="eye" onRender={count("eye")}>
        <PictureEye stage={stage} pic={pic} />
      </Profiler>
      <Profiler id="camera" onRender={count("camera")}>
        <PictureCamera stage={stage} pic={pic} />
      </Profiler>
    </>,
  );
  expect(view.getByTestId("studio-triad")).toBeTruthy();
  // The first picture as the page has it, once what the mount set going has settled.
  show(camera(0, 0.3));
  const first = { ...drawn };
  // Twenty-five pictures of a camera that follows a player across, never turning.
  for (let i = 1; i <= 25; i++) show(camera(i * 0.4, 0.3));
  expect(drawn.eye).toBe(first.eye);
  expect(drawn.camera).toBe(first.camera);
  // The camera turns: the axes are drawn again, once.
  show(camera(10, 0.9));
  expect(drawn.eye).toBe(first.eye! + 1);
  expect(drawn.camera).toBe(first.camera);
});
