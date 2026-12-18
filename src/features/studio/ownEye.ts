/**
 * An eye of the editor's own on a paused 3D game: the picture drawn from somewhere other than
 * the game's camera, the game untouched. The engine draws it (`frame.capture` asked with an
 * `eye`: where it is, how it is turned, how wide it sees), read-only: nothing of the world
 * changes and nothing is kept. An engine that takes no eye (r185 and before) refuses the
 * parameter in its own words, and the editor then has no Orbit: the picture is the game's
 * camera's, always.
 *
 * Pure here: going round a point, where an eye looks, and where the world's axes point on a
 * picture (the corner's triad), from the camera's matrix alone.
 */
import { create } from "zustand";
import { call, commands, type EngineEye } from "@/platform/ipc";
import { AXES, rayAt, type Axis } from "./axis3d";
import { frameOf } from "./frames3d";
import { errorText } from "./model";
import { placeNow } from "./move3d";
import { rotate, type Quat, type Vec3 } from "./project3d";
import { game, useStudio } from "./store";

/** A flat view, with no perspective: from above, from the front (down the world's -z) or from the right side. */
export type Flat = "top" | "front" | "side";

/**
 * Where an eye is in the world, how it is turned (it looks down its own -z), and how wide it
 * sees, in degrees. `ortho`, set: it is flat (Top, Front or Side, r191 on), and shows that
 * many world units from its picture's bottom to its top, whatever its `fov`.
 */
export interface Eye {
  at: Vec3;
  turn: Quat;
  fov: number;
  ortho?: number | null;
}

/** A picture's size in pixels. */
export interface Size {
  width: number;
  height: number;
}

/** The most pixels each way the engine draws an eye's picture at. */
const MOST = 4096;

/** A size as whole pixels the engine draws at: null when it is less than one each way. */
export function rounded(size: Size | null): Size | null {
  if (!size) return null;
  const [width, height] = [Math.min(MOST, Math.floor(size.width)), Math.min(MOST, Math.floor(size.height))];
  return width >= 1 && height >= 1 ? { width, height } : null;
}

/**
 * An eye as the host takes it: a flat one with no field of view, and the picture it is drawn
 * at, exactly that size (the frame's when none).
 */
export function eyeAsked(eye: Eye, size: Size | null): EngineEye {
  const ortho = eye.ortho ?? null;
  const at = rounded(size);
  return {
    at: [eye.at[0], eye.at[1], eye.at[2]],
    turn: [eye.turn[0], eye.turn[1], eye.turn[2], eye.turn[3]],
    fov: ortho === null ? eye.fov : null,
    ortho,
    width: at?.width ?? null,
    height: at?.height ?? null,
  };
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Vec3): Vec3 => {
  const long = Math.hypot(...a) || 1;
  return [a[0] / long, a[1] / long, a[2] / long];
};

/** The way an eye looks, of length 1. */
export const aheadOf = (eye: Eye): Vec3 => rotate(eye.turn, [0, 0, -1]);

/** The turn of an eye whose own x, y and z are these three of the world. */
function turnOf(right: Vec3, up: Vec3, back: Vec3): Quat {
  const [m00, m11, m22] = [right[0], up[1], back[2]];
  const trace = m00 + m11 + m22;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    return [(up[2] - back[1]) / s, (back[0] - right[2]) / s, (right[1] - up[0]) / s, s / 4];
  }
  if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    return [s / 4, (up[0] + right[1]) / s, (back[0] + right[2]) / s, (up[2] - back[1]) / s];
  }
  if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    return [(up[0] + right[1]) / s, s / 4, (back[1] + up[2]) / s, (back[0] - right[2]) / s];
  }
  const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
  return [(back[0] + right[2]) / s, (back[1] + up[2]) / s, s / 4, (right[1] - up[0]) / s];
}

/** How near straight up or down an eye may look at its point, in degrees from level. */
const STEEPEST = 89;

/** The three of the world each flat view's own x, y and z are: it looks down its own -z. */
const FLATS: Record<Flat, { right: Vec3; up: Vec3; back: Vec3 }> = {
  top: { right: [1, 0, 0], up: [0, 0, -1], back: [0, 1, 0] },
  front: { right: [1, 0, 0], up: [0, 1, 0], back: [0, 0, 1] },
  side: { right: [0, 0, -1], up: [0, 1, 0], back: [1, 0, 0] },
};

/** How far back from the point it looks at a flat eye stands: what is nearer the eye than that is not cut. */
const STANDS = 100;

/** A flat eye looking at `pivot` from above, the front or the right side, showing `tall` world units from its bottom to its top. */
export function flatEye(flat: Flat, pivot: Vec3, tall: number, fov = 60): Eye {
  const { right, up, back } = FLATS[flat];
  return {
    at: [pivot[0] + back[0] * STANDS, pivot[1] + back[1] * STANDS, pivot[2] + back[2] * STANDS],
    turn: turnOf(right, up, back),
    fov,
    ortho: tall,
  };
}

/** Which flat view an eye is: null for one with perspective, or flat another way. */
export function flatOf(eye: Eye | null): Flat | null {
  if (!eye?.ortho) return null;
  const ahead = aheadOf(eye);
  return (
    (Object.keys(FLATS) as Flat[]).find((flat) => {
      const back = FLATS[flat].back;
      return Math.abs(dot(ahead, back) + 1) < 1e-6;
    }) ?? null
  );
}

/**
 * The eye as one with perspective (`fov` degrees) where it is flat, looking at `pivot` from as
 * far as shows as much there as the flat one did; one with perspective already, as it is.
 */
function withDepth(eye: Eye, pivot: Vec3, fov: number): Eye {
  if (!eye.ortho) return eye;
  const far = eye.ortho / (2 * Math.tan((fov * Math.PI) / 360));
  const back = rotate(eye.turn, [0, 0, 1]);
  return { at: [pivot[0] + back[0] * far, pivot[1] + back[1] * far, pivot[2] + back[2] * far], turn: eye.turn, fov };
}

/**
 * The eye gone round `pivot`: `yaw` degrees about the world's y and `pitch` degrees up over
 * it, as far from the point as it was and looking at it, never rolled. A flat eye goes round
 * as one with perspective (`fov`, the game camera's), showing as much at the point.
 */
export function orbited(seen: Eye, pivot: Vec3, yaw: number, pitch: number, fov = seen.fov): Eye {
  const eye = withDepth(seen, pivot, fov);
  const from = sub(eye.at, pivot);
  const far = Math.hypot(...from) || 1;
  const round = Math.atan2(from[0], from[2]) + (yaw * Math.PI) / 180;
  const level = (Math.asin(Math.max(-1, Math.min(1, from[1] / far))) * 180) / Math.PI;
  const high = (Math.max(-STEEPEST, Math.min(STEEPEST, level + pitch)) * Math.PI) / 180;
  const back: Vec3 = [Math.sin(round) * Math.cos(high), Math.sin(high), Math.cos(round) * Math.cos(high)];
  const right = unit(cross([0, 1, 0], back));
  const up = cross(back, right);
  return {
    at: [pivot[0] + back[0] * far, pivot[1] + back[1] * far, pivot[2] + back[2] * far],
    turn: turnOf(right, up, back),
    fov: eye.fov,
  };
}

/** How near the point it goes round an eye may come, in the world's units. */
const NEAREST = 0.2;

/** The eye moved to `factor` times as far from `pivot` as it was, along the line between them: its turn kept. */
export function dollied(eye: Eye, pivot: Vec3, factor: number): Eye {
  const from = sub(eye.at, pivot);
  const far = Math.hypot(...from);
  if (!far) return eye;
  const to = Math.max(NEAREST, far * factor) / far;
  return { ...eye, at: [pivot[0] + from[0] * to, pivot[1] + from[1] * to, pivot[2] + from[2] * to] };
}

/** The eye moved `right` and `up` across what it sees, in the world's units: its turn kept. */
export function panned(eye: Eye, right: number, up: number): Eye {
  const [x, y] = [rotate(eye.turn, [1, 0, 0]), rotate(eye.turn, [0, 1, 0])];
  return {
    ...eye,
    at: [
      eye.at[0] + x[0] * right + y[0] * up,
      eye.at[1] + x[1] * right + y[1] * up,
      eye.at[2] + x[2] * right + y[2] * up,
    ],
  };
}

/**
 * Where each axis of the world points as a picture's camera sees it: `x` to the right, `y` up
 * the picture, `z` at the camera, the three of length 1 together. Null with a matrix that
 * cannot be turned back.
 */
export function triadOf(
  m: readonly number[],
  width: number,
  height: number,
): { axis: Axis; x: number; y: number; z: number }[] | null {
  const [cx, cy] = [width / 2, height / 2];
  const [mid, side, over] = [
    rayAt(m, cx, cy, width, height),
    rayAt(m, cx + 1, cy, width, height),
    rayAt(m, cx, cy - 1, width, height),
  ];
  if (!mid || !side || !over) return null;
  // The camera's own right and up: across the rays of the pixels beside and over the middle one.
  const back: Vec3 = [-mid.dir[0], -mid.dir[1], -mid.dir[2]];
  const flat = (d: Vec3) =>
    unit(sub(d, [mid.dir[0] * dot(d, mid.dir), mid.dir[1] * dot(d, mid.dir), mid.dir[2] * dot(d, mid.dir)]));
  const far = (ray: { from: Vec3; dir: Vec3 }) =>
    sub(
      [ray.from[0] + ray.dir[0], ray.from[1] + ray.dir[1], ray.from[2] + ray.dir[2]],
      [mid.from[0] + mid.dir[0], mid.from[1] + mid.dir[1], mid.from[2] + mid.dir[2]],
    );
  const [right, up] = [flat(far(side)), flat(far(over))];
  const world: Record<Axis, Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
  return AXES.map((axis) => ({ axis, x: dot(world[axis], right), y: dot(world[axis], up), z: dot(world[axis], back) }));
}

/** Whether a refusal says the engine takes no eye: no such parameter (E0413 naming it), or no such command. */
export function eyeLacks(refusal: unknown): boolean {
  const said = errorText(refusal);
  return /^E0412\b/.test(said) || (/^E0413\b/.test(said) && /"eye"/.test(said));
}

interface EyeState {
  /** Whether the engine draws from an eye: null until it has been asked. */
  has: boolean | null;
  /** The game camera's own place, turn and width of view, as the engine has them; null for a game with none. */
  game: Eye | null;
  /** The editor's eye, while the picture, its picks and its boxes are not the game camera's. */
  eye: Eye | null;
  /** The pane's room for the picture, in pixels: the size an eye's picture is drawn at, filling it. */
  pane: Size | null;
  /** The size held while the eye is being moved by hand: one picture size from a press to its letting go. */
  holding: Size | null;
}

export const useOwnEye = create<EyeState>(() => ({ has: null, game: null, eye: null, pane: null, holding: null }));

/** Reads the game camera's own numbers: the first thing with a Camera. */
export async function readGameEye(): Promise<void> {
  const id = useStudio.getState().cameras[0];
  if (!id) return useOwnEye.setState({ game: null });
  const values = await call(commands.engineEntity(id)).catch(() => null);
  const own = values && frameOf(values);
  const fov = values?.find((c) => c.component === "Camera")?.fields.find((f) => f.name === "fov")?.value;
  const wide = fov?.kind === "number" || fov?.kind === "int" ? fov.value : null;
  if (useStudio.getState().cameras[0] !== id) return;
  useOwnEye.setState({ game: own && wide !== null ? { at: own.at, turn: own.turn, fov: wide } : null });
}

/**
 * Asks the engine whether it draws from an eye, once a game: what the frame shows as the game
 * camera's own eye would see it (`frame.view`: it draws nothing and looks at no thing, so it
 * costs the same in a world of ninety thousand things as in an empty one). An engine whose
 * `frame.view` knows no eye is asked the older way, what is at the picture's first pixel
 * (`frame.at`, which meets every thing on its way). An engine from before r188 refuses the
 * parameter there too.
 */
export async function askForEye(): Promise<void> {
  const game = useOwnEye.getState().game;
  if (!game) return;
  const eye = { at: game.at, turn: game.turn, fov: game.fov };
  try {
    await call(commands.engineRead("frame.view", JSON.stringify({ eye })));
    useOwnEye.setState({ has: true });
    return;
  } catch {
    // It does not say so of the frame: the pixel is asked.
  }
  try {
    await call(commands.engineRead("frame.at", JSON.stringify({ x: 0, y: 0, eye })));
    useOwnEye.setState({ has: true });
  } catch (e) {
    // Refused for another reason, the engine knows the parameter.
    useOwnEye.setState({ has: !eyeLacks(e) });
  }
}

/** The screen's pixels to one of the page's: an eye's picture is drawn at the pane's pixels, sharp. */
const scale = () => (typeof window !== "undefined" && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1);

/** A size in the page's pixels as the screen's: what the engine draws at to fill it sharply. */
export const atScale = (size: Size | null): Size | null =>
  size && { width: size.width * scale(), height: size.height * scale() };

/** The room an eye's picture fills now, in the page's pixels: the one held through a gesture, else the pane's. */
const roomNow = (): Size | null => useOwnEye.getState().holding ?? useOwnEye.getState().pane;

/** The size an eye's picture is asked at for `room`: its pixels at the screen's scale, whole. */
const sizeFor = (room: Size | null): Size | null => rounded(atScale(room));

/** The last eye asked for while one is being drawn: only the newest is asked next. */
let wanted: Eye | null | undefined;
let drawing: Promise<void> | null = null;
/** The room the eye on screen was drawn for, in the page's pixels. */
let drawnFor: Size | null = null;

/**
 * The picture, its picks and its boxes are from the editor's eye from now on, drawn at the
 * pane's size so that it fills it; with none, the game camera's again, at the game's own
 * shape. The eye is the editor's alone: the engine draws from it and nothing of the game is
 * written. Asked faster than the engine draws, only the newest is drawn.
 */
export function lookFrom(eye: Eye | null): Promise<void> {
  chosen = true;
  return look(eye);
}

/** Whether an eye was asked for in this game, by a hand or a view: the rest eye is then not put back. */
let chosen = false;

function look(eye: Eye | null): Promise<void> {
  if (eye && (!useOwnEye.getState().has || useStudio.getState().playing)) return Promise.resolve();
  if (!eye && !useOwnEye.getState().eye && wanted === undefined) return Promise.resolve();
  useOwnEye.setState({ eye });
  wanted = eye;
  drawing ??= (async () => {
    const mine = game.generation();
    try {
      while (wanted !== undefined) {
        const next = wanted;
        wanted = undefined;
        const room = next && roomNow();
        // oxlint-disable-next-line no-await-in-loop -- sends only the latest wanted value, after the one before has landed
        const frame = await call(commands.engineEye(next && eyeAsked(next, sizeFor(room))));
        if (mine !== game.generation()) return;
        drawnFor = room;
        if (!useStudio.getState().playing) game.showFrame(frame);
      }
    } catch {
      // An eye the engine refuses is not kept there: nor here.
      wanted = undefined;
      if (mine === game.generation()) useOwnEye.setState({ eye: null });
    } finally {
      drawing = null;
    }
  })();
  return drawing;
}

/**
 * The pane's room for the picture is now `size`: an eye's picture is drawn again to fill it,
 * unless the eye is being moved by hand, which keeps one size until it is let go.
 */
export function fitPane(size: Size | null): void {
  useOwnEye.setState({ pane: size });
  const { eye, holding } = useOwnEye.getState();
  const [now, was] = [sizeFor(roomNow()), sizeFor(drawnFor)];
  if (eye && !holding && (now?.width !== was?.width || now?.height !== was?.height)) void lookFrom(eye);
}

/** The eye is being moved by hand (`true`): its pictures keep the size they have until it is let go. */
export function holdSize(on: boolean): void {
  useOwnEye.setState((s) => ({ holding: on ? (s.holding ?? drawnFor ?? s.pane) : null }));
  if (!on) fitPane(useOwnEye.getState().pane);
}

/** The eye the picture is drawn from now: the editor's, else the game camera's. */
export const seeing = (): Eye | null => useOwnEye.getState().eye ?? useOwnEye.getState().game;

/** How far ahead the eye goes round when nothing is picked. */
const AHEAD = 8;

/**
 * The point the eye goes round, comes nearer to and is panned at the depth of, as known at
 * once: the picked thing, else a little ahead (`middleOf` says what is in the middle).
 */
export function pivotOf(): Vec3 | null {
  const from = seeing();
  if (!from) return null;
  const ahead = aheadOf(from);
  const far = from.ortho ? STANDS : AHEAD;
  return placeNow() ?? [from.at[0] + ahead[0] * far, from.at[1] + ahead[1] * far, from.at[2] + ahead[2] * far];
}

/**
 * The point of the world in the middle of the picture on screen: where the ray through its
 * middle pixel first meets a thing (`frame.at`, from the eye it is drawn from). Null where it
 * meets nothing, or the engine does not say where.
 */
export async function middleOf(): Promise<Vec3 | null> {
  const picture = useStudio.getState().picture;
  if (!picture) return null;
  const middle = { x: Math.floor(picture.width / 2), y: Math.floor(picture.height / 2) };
  const said = await call(commands.engineRead("frame.at", JSON.stringify(middle))).catch(() => null);
  const hits = (said ? (JSON.parse(said) as { hits?: { point?: unknown }[] }).hits : null) ?? [];
  const point = hits.find((hit) => Array.isArray(hit.point) && hit.point.length === 3)?.point;
  return (point as Vec3 | undefined) ?? null;
}

/** The game camera's field of view, which an eye with perspective sees with. */
const fovNow = () => useOwnEye.getState().game?.fov ?? seeing()?.fov ?? 60;

/** The editor's eye goes round the picked thing, or the point it looks at: degrees round, and up over. */
export function orbit(pivot: Vec3, yaw: number, pitch: number): Promise<void> {
  const from = seeing();
  return from ? lookFrom(orbited(from, pivot, yaw, pitch, fovNow())) : Promise.resolve();
}

/** The editor's eye comes nearer the point it goes round, or goes further: `factor` times as far. A flat one shows `factor` times as much. */
export function dolly(pivot: Vec3, factor: number): Promise<void> {
  const from = seeing();
  if (!from) return Promise.resolve();
  if (from.ortho) return lookFrom({ ...from, ortho: Math.max(NEAREST, from.ortho * factor) });
  return lookFrom(dollied(from, pivot, factor));
}

/** The editor's eye moves across what it sees, in the world's units. */
export function pan(right: number, up: number): Promise<void> {
  const from = seeing();
  return from ? lookFrom(panned(from, right, up)) : Promise.resolve();
}

/** How many world units tall the picture is at `pivot`, as `eye` sees it. */
function tallAt(eye: Eye, pivot: Vec3): number {
  if (eye.ortho) return eye.ortho;
  return 2 * Math.hypot(...sub(pivot, eye.at)) * Math.tan((eye.fov * Math.PI) / 360);
}

/** Looks at the picked thing, or the point the eye looks at, from above, the front or the side, flat, as large as it was there. */
export function lookFlat(flat: Flat): Promise<void> {
  const [from, pivot] = [seeing(), pivotOf()];
  if (!from || !pivot) return Promise.resolve();
  return lookFrom(flatEye(flat, pivot, tallAt(from, pivot), fovNow()));
}

/** Looks with perspective again: from where the flat eye showed as much, or the game camera's place. */
export function lookDeep(): Promise<void> {
  const [from, pivot] = [seeing(), pivotOf()];
  if (!from || !pivot) return Promise.resolve();
  if (useOwnEye.getState().eye && !from.ortho) return Promise.resolve();
  return lookFrom(withDepth(from, pivot, fovNow()));
}

/** The editor's eye at rest: depth frame 1's "Perspective · 40°", from the game camera's place. */
export const REST_FOV = 40;

/**
 * At rest a 3D game is seen from the editor's own eye, its picture the whole pane (depth frame 1):
 * from the game camera's place and turn, 40° wide. The game's camera is a choice in the corner's
 * menu (0). Only once an engine that draws from an eye says so and the pane has its size, and
 * not while the game plays.
 */
function restEye(): void {
  const { has, game, eye, pane } = useOwnEye.getState();
  if (chosen || has !== true || !game || !pane || eye || useStudio.getState().playing) return;
  chosen = true;
  void look({ at: game.at, turn: game.turn, fov: REST_FOV });
}

/**
 * Follows the game: its camera read with each new set of cameras, the engine asked once, no
 * eye of another game kept, and none while the game plays (the engine draws a playing game
 * from its own camera).
 */
export function installEye(): () => void {
  // The engine says it draws from an eye, or the game camera is first read after it did: the eye at rest.
  const rest = useOwnEye.subscribe((s, was) => {
    if ((s.has === true && was.has !== true) || (s.game && !was.game) || (s.pane && !was.pane)) restEye();
  });
  const follow = useStudio.subscribe((s, was) => {
    if (s.project !== was.project || s.phase !== was.phase) {
      wanted = undefined;
      drawnFor = null;
      chosen = false;
      useOwnEye.setState({ has: null, game: null, eye: null, holding: null });
    }
    if (s.playing && !was.playing && useOwnEye.getState().eye) useOwnEye.setState({ eye: null });
    if (!s.playing && was.playing) restEye();
    if (s.cameras !== was.cameras || s.step !== was.step || s.values !== was.values)
      void readGameEye().then(() => {
        if (useOwnEye.getState().has === null) void askForEye();
      });
  });
  return () => {
    rest();
    follow();
  };
}
