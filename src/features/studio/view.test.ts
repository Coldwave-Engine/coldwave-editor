import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  listener: null as null | ((shown: { view?: unknown }) => void),
  shownView: { left: 0, bottom: 0, right: 640, top: 360 } as unknown,
  camera: { left: 100, bottom: 50, right: 740, top: 410 },
}));

vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: { engineCamera: async () => world.camera },
}));
vi.mock("./frames", () => ({
  onShown: (listener: (shown: { view?: unknown }) => void) => {
    world.listener = listener;
    return () => (world.listener = null);
  },
}));
vi.mock("./Rulers", () => ({ useShownView: () => world.shownView }));

import { fromPicture, installView, known, toPicture, useCamera, useCameraOnPicture, useShown, useView } from "./view";

const shown = { left: 0, bottom: 0, right: 640, top: 360 };

describe("the view helper", () => {
  it("puts the camera's rectangle on a picture twice as wide about the middle", () => {
    const wide = { left: -320, bottom: -180, right: 960, top: 540 };
    expect(toPicture(shown, wide)).toEqual({ left: 25, top: 25, width: 50, height: 50 });
  });

  it("finds the world point under a place on the picture, y up", () => {
    expect(fromPicture(0, 0, shown)).toEqual({ x: 0, y: 360 });
    expect(fromPicture(0.5, 0.25, shown)).toEqual({ x: 320, y: 270 });
  });

  it("takes only a rectangle with every side known and some size", () => {
    expect(known({ left: 0, bottom: 0, right: null, top: 1 })).toBeNull();
    expect(known({ left: 1, bottom: 0, right: 1, top: 1 })).toBeNull();
    expect(known(null)).toBeNull();
    expect(known(shown)).toEqual(shown);
  });

  it("gives the picture's own view as the shown rectangle", () => {
    expect(renderHook(() => useShown()).result.current).toEqual(shown);
  });

  it("keeps the camera with each picture: the picture's own view, or the engine's camera while wider", async () => {
    const stop = installView();
    world.listener?.({ view: shown });
    expect(renderHook(() => useCamera()).result.current).toEqual(shown);

    useView.setState({ wide: true });
    world.listener?.({ view: { left: -320, bottom: -180, right: 960, top: 540 } });
    await vi.waitFor(() => expect(useView.getState().camera).toEqual(world.camera));

    stop();
    expect(world.listener).toBeNull();
  });

  it("keeps the camera's rectangle while the camera stands, so what follows it draws only when it moves", () => {
    useView.setState({ wide: false, camera: null });
    const stop = installView();
    world.listener?.({ view: { ...shown } });
    const first = useView.getState().camera;
    let changes = 0;
    const off = useView.subscribe(() => changes++);
    world.listener?.({ view: { ...shown } });
    world.listener?.({ view: { ...shown } });
    expect(changes).toBe(0);
    expect(useView.getState().camera).toBe(first);
    world.listener?.({ view: { ...shown, left: 8, right: 648 } });
    expect(changes).toBe(1);
    off();
    stop();
  });

  it("says where the camera's rectangle is on the picture shown", () => {
    useView.setState({ camera: { left: 160, bottom: 90, right: 480, top: 270 } });
    expect(renderHook(() => useCameraOnPicture()).result.current).toEqual({ left: 25, top: 25, width: 50, height: 50 });
  });
});
