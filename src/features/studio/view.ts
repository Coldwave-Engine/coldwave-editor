/**
 * What part of the world the picture shows, and where the game's camera is in it. Most of
 * the time the picture is the camera's own view. Zoomed out or panned past it while paused,
 * the picture is a wider part of the world (the engine draws it at the camera's own scale);
 * the camera's rectangle is then a part of the picture, framed by the eye's "The camera's
 * frame" and the rest of the picture dimmed. One place for both rectangles, and one way to
 * put a world rectangle on the picture, for everything drawn over it.
 */
import { useMemo } from "react";
import { create } from "zustand";
import { call, commands, type EngineView } from "@/platform/ipc";
import { onShown } from "./frames";
import { useShownView } from "./Rulers";

/** A rectangle in the world, every side known (y up). */
export interface Rect {
  left: number;
  bottom: number;
  right: number;
  top: number;
}

/** The engine's rectangle with every side known, or null (a side the engine left out). */
export function known(view: EngineView | null | undefined): Rect | null {
  if (!view) return null;
  const { left, bottom, right, top } = view;
  if (left === null || bottom === null || right === null || top === null) return null;
  if (!(right > left) || !(top > bottom)) return null;
  return { left, bottom, right, top };
}

interface ViewState {
  /** The camera's rectangle in the world, as the engine says it; null before a picture. */
  camera: Rect | null;
  /** A wider part of the world is asked for in place of the camera's. */
  wide: boolean;
}

export const useView = create<ViewState>(() => ({ camera: null, wide: false }));

/** The camera's rectangle in the world. */
export function useCamera(): Rect | null {
  return useView((s) => s.camera);
}

/** The part of the world the picture on screen shows (the camera's, or a wider one). */
export function useShown(): Rect | null {
  const view = useShownView();
  return useMemo(() => known(view), [view]);
}

/** Where `rect` (world units, y up) is on a picture showing `shown`: percent of it, from its top-left. */
export function toPicture(rect: Rect, shown: Rect): { left: number; top: number; width: number; height: number } {
  const w = shown.right - shown.left;
  const h = shown.top - shown.bottom;
  return {
    left: ((rect.left - shown.left) / w) * 100,
    top: ((shown.top - rect.top) / h) * 100,
    width: ((rect.right - rect.left) / w) * 100,
    height: ((rect.top - rect.bottom) / h) * 100,
  };
}

/**
 * Where the camera's rectangle is on the picture shown now, as `toPicture` gives it (percent of
 * the picture from its top-left): the whole picture while it is the camera's own, a part of it
 * while wider, partly or wholly off it while moved past the camera. Null before a picture.
 */
export function useCameraOnPicture(): { left: number; top: number; width: number; height: number } | null {
  const camera = useCamera();
  const shown = useShown();
  return useMemo(() => (camera && shown ? toPicture(camera, shown) : null), [camera, shown]);
}

/** The world point at (`u`, `v`), fractions of a picture showing `shown` from its top-left. */
export function fromPicture(u: number, v: number, shown: Rect): { x: number; y: number } {
  return { x: shown.left + u * (shown.right - shown.left), y: shown.top - v * (shown.top - shown.bottom) };
}

/** The camera, read again: from the engine while the picture is wider, else the picture's own view. */
async function readCamera(shownView: EngineView | null): Promise<void> {
  const camera = useView.getState().wide ? await call(commands.engineCamera()).catch(() => null) : shownView;
  const now = known(camera);
  // A camera that stands keeps its rectangle: what follows it draws again only when it moves.
  const was = useView.getState().camera;
  if (was && now && (["left", "bottom", "right", "top"] as const).every((side) => was[side] === now[side])) return;
  useView.setState({ camera: now });
}

/** Keeps the camera's rectangle with each picture shown. */
export function installView(): () => void {
  return onShown((shown) => void readCamera(shown.view ?? null));
}
