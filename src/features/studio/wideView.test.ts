import { beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  asked: [] as unknown[],
  shown: [] as unknown[],
  lens: { zoom: 1, x: 0, y: 0 },
}));

vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: {
    engineSetView: async (view: unknown) => (world.asked.push(view), { width: 1280, height: 720, view }),
  },
}));
vi.mock("./lens", () => ({
  FIT: { zoom: 1, x: 0, y: 0 },
  measured: () => ({ fitted: { width: 640, height: 360 }, stage: { width: 800, height: 500 }, frameWidth: 640 }),
  useLens: { getState: () => world.lens },
  look: (next: typeof world.lens) => (world.lens = next),
  zoomedWhole: (lens: typeof world.lens, factor: number) => ({ ...lens, zoom: lens.zoom * factor }),
  panned: (lens: typeof world.lens, dx: number, dy: number) => ({ ...lens, x: lens.x + dx, y: lens.y + dy }),
}));
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  return {
    useStudio: create(() => ({
      playing: false,
      phase: "ready",
      project: "/g/game.toml",
      picture: { width: 640, height: 360 },
    })),
    game: { showFrame: (frame: unknown) => world.shown.push(frame) },
  };
});
vi.mock("./frames", () => ({ onShown: () => () => {} }));
vi.mock("./Rulers", () => ({ useShownView: () => null }));

import { useStudio } from "./store";
import { useView } from "./view";
import { bounded, fitView, installWideView, MOST_WIDE, panView, scaledAbout, zoomView } from "./wideView";

const camera = { left: 0, bottom: 0, right: 640, top: 360 };
const settle = () => vi.advanceTimersByTimeAsync(100);

beforeEach(async () => {
  vi.useFakeTimers();
  useStudio.setState({ playing: false });
  fitView();
  await settle();
  world.asked = [];
  world.shown = [];
  world.lens = { zoom: 1, x: 0, y: 0 };
  useView.setState({ camera, wide: false });
});

describe("a part of the world wider than the camera's", () => {
  it("grows about a point that stays put", () => {
    expect(scaledAbout(camera, 2, 320, 180)).toEqual({ left: -320, right: 960, bottom: -180, top: 540 });
    expect(scaledAbout(camera, 2, 0, 0)).toEqual({ left: 0, right: 1280, bottom: 0, top: 720 });
  });

  it("is never smaller than the camera's nor wider than MOST_WIDE times it", () => {
    expect(bounded(scaledAbout(camera, 0.5, 320, 180), camera)).toEqual(camera);
    const most = bounded(scaledAbout(camera, 10, 320, 180), camera);
    expect(most.right - most.left).toBe(640 * MOST_WIDE);
  });

  it("is asked for once a run of wheel steps out settles, about the pointer", async () => {
    zoomView(0.5, 0, 0);
    expect(useView.getState().wide).toBe(true);
    await settle();
    expect(world.asked).toEqual([{ left: -320, right: 960, bottom: -180, top: 540 }]);
    expect(world.shown).toHaveLength(1);
  });

  it("comes back to the camera's own view when closer again, then the lens magnifies", async () => {
    zoomView(0.5, 0, 0);
    await settle();
    zoomView(2, 0, 0);
    await settle();
    expect(world.asked.at(-1)).toBeNull();
    expect(useView.getState().wide).toBe(false);
    zoomView(2, 0, 0);
    expect(world.lens.zoom).toBe(2);
  });

  it("moves past the camera when dragged while fitted: a drag right shows what is left of it", async () => {
    panView(64, 0);
    await settle();
    expect(world.asked).toEqual([{ left: -64, right: 576, bottom: 0, top: 360 }]);
  });

  it("moves the picture, not the world, while the lens is closer", async () => {
    world.lens = { zoom: 2, x: 0, y: 0 };
    panView(10, 0);
    await settle();
    expect(world.asked).toEqual([]);
    expect(world.lens.x).toBe(10);
  });

  it("is the camera's own again as the game plays, and nothing is asked", async () => {
    const stop = installWideView();
    zoomView(0.5, 0, 0);
    useStudio.setState({ playing: true });
    await settle();
    expect(useView.getState().wide).toBe(false);
    expect(world.asked).toEqual([]);
    stop();
  });
});
