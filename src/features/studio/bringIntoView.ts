/**
 * A thing picked from a list is brought into view (D2, D10): in a 3D game the editor's eye
 * turns to it and stands as far off as it was, or eight metres when it was nearer or much
 * further; a flat eye slides over it. In a flat game the picture frames it as F does. Nothing
 * of the game is moved or written: the eye is the editor's alone.
 */
import { executeAction } from "@/platform/actions";
import { ownFrame, placeNow, useAxes } from "./move3d";
import { aheadOf, lookFrom, seeing, useOwnEye, type Eye } from "./ownEye";
import { is3D } from "./space";
import { useStudio } from "./store";

type Vec3 = readonly [number, number, number];

/** How far from a thing the eye stands when it comes to it, at the least and at the most. */
const NEAREST = 3;
const FURTHEST = 24;
const STANDS = 8;

/** The eye turned as `eye` is, moved so that `place` is straight ahead of it at a good distance. */
export function eyeOn(eye: Eye, place: Vec3): Eye {
  const ahead = aheadOf(eye);
  const now = Math.hypot(eye.at[0] - place[0], eye.at[1] - place[1], eye.at[2] - place[2]);
  const far = eye.ortho ? now || STANDS : now >= NEAREST && now <= FURTHEST ? now : STANDS;
  return { ...eye, at: [place[0] - ahead[0] * far, place[1] - ahead[1] * far, place[2] - ahead[2] * far] };
}

/**
 * Waits until the picked thing's values have come, and in 3D its place in the world (a thing
 * under another waits for its parent's), or a while has passed; then a moment more for where
 * it is drawn, asked beside its values.
 */
async function settled(id: string, ms = 2000): Promise<void> {
  const ready = () => {
    const s = useStudio.getState();
    if (s.selection !== id) return true;
    return s.values.length > 0 && (!is3D(s.components) || placeNow() !== null || useAxes.getState().parent?.of === id);
  };
  const until = Date.now() + ms;
  // oxlint-disable-next-line no-await-in-loop -- one look a tenth of a second, until the answer has come
  while (!ready() && Date.now() < until) await new Promise((done) => setTimeout(done, 100));
  await new Promise((done) => setTimeout(done, 150));
}

/**
 * Picks `id` from a list, and brings it into view when the picture does not draw it: a thing
 * the picture shows stays where it is, and the view with it.
 */
export async function pickFromList(id: string): Promise<void> {
  await executeAction("studio.selectEntity", id);
  await settled(id);
  const { selection, boxes, phase } = useStudio.getState();
  if (selection !== id || phase !== "ready" || boxes.some((b) => b.id === id)) return;
  await bringIntoView();
}

/** Brings the picked thing into view, once its place is known. */
export async function bringIntoView(): Promise<void> {
  if (!is3D(useStudio.getState().components)) {
    await executeAction("studio.view.frame").catch(() => {});
    return;
  }
  const from = seeing();
  // Under a thing with no place of its own (a group), its own numbers are where it stands.
  const place = placeNow() ?? ownFrame()?.at ?? null;
  if (!from || !place || !useOwnEye.getState().has) return;
  await lookFrom(eyeOn(from, place));
}
