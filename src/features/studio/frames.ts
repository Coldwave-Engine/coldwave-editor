/**
 * The game's pictures on their way to the screen, outside React. Only the newest picture
 * matters: one that arrives while another is being decoded waits alone, and a later one
 * takes its place, so a slow page shows fewer pictures, never old ones. A picture is drawn
 * straight onto the Display's canvas; no component renders because one arrived.
 */
import { pixelsOf } from "@/platform/enginePlayed";
import type { EngineFrame, EngineView } from "@/platform/ipc";
import { noteKept, reached } from "./kept";
import { keysAt, loopSaw } from "./loop";
import { matrixOf } from "./project3d";
import { theCount } from "./selfCount";
import { notePicture, resetSelfProfile, type PictureParts } from "./selfProfile";

/** What the Display shows now. */
export interface Shown {
  step: number;
  width: number;
  height: number;
  /** Time the engine took to step and draw it. */
  ms: number;
  /** The part of the world it shows, when the engine says. */
  view: EngineView | null;
  /** A 3D game's camera as this picture was drawn with it (16 numbers, world to clip); null from a 2D game or an engine that does not say. */
  matrix: readonly number[] | null;
}

/** How many of the latest pictures' ages are kept for `feedStats`. */
const AGES_KEPT = 240;

let canvas: HTMLCanvasElement | null = null;
/** A second, small view of the same picture: the game's card beside the conversation alone. */
let mirror: HTMLCanvasElement | null = null;
/**
 * A picture's PNG file: as bytes, the way a playing game's come (`enginePlayed.ts`), or as the
 * base64 text of a command's answer, made bytes when its turn comes.
 */
type Png = Uint8Array<ArrayBuffer> | string;
let waiting: { frame: EngineFrame; png: Png } | null = null;
/** The PNG of the newest picture with one: a picture the engine says is that one again (`same`) is it. */
let lastPng: Png = "";
let decoding = false;
/**
 * The picture on the canvas, kept to draw again on a canvas that mounts later: decoded from a
 * PNG, or a playing game's pixels as the engine shared them, put on the canvas as they are.
 */
type Picture = ImageBitmap | ImageData;
let bitmap: Picture | null = null;
/** A decoded picture is let go of; pixels are only memory. */
const letGo = (picture: Picture | null) => picture && "close" in picture && picture.close();
let shown: Shown | null = null;
/** Bumped by `resetFeed`: a picture decoded for an earlier game is thrown away. */
let epoch = 0;
const listeners = new Set<(shown: Shown) => void>();
const counts = { offered: 0, drawn: 0, dropped: 0 };
/** From the engine starting the step to the picture on the canvas, in milliseconds. */
const ages: number[] = [];

/**
 * One picture shown, and where its time went, in milliseconds: what the engine's host took to
 * step the game and capture it (`engine`), from its being sent to its arriving here (`sent`),
 * waiting for the picture before it to be decoded (`waiting`), and being decoded and drawn
 * (`decoded`). All but `engine` are counted here, by this window's clock.
 */
export interface PictureTime {
  step: number;
  /** When it was drawn, by `performance.now()`. */
  at: number;
  engine: number;
  sent: number;
  waiting: number;
  decoded: number;
}

/** How long the pictures shown are kept for `pace`. */
export const PACE_MS = 10_000;
const pictures: PictureTime[] = [];
/** When the waiting picture arrived, by this window's clocks. */
let arrived = { wall: 0, now: 0 };

/** The browser's own base64 decoder, where it has one (WebKit since 18.2): ten times the loop's speed. */
const fromBase64 = (Uint8Array as unknown as { fromBase64?: (text: string) => Uint8Array<ArrayBuffer> }).fromBase64;

function bytes(base64: string): Uint8Array<ArrayBuffer> {
  if (fromBase64) return fromBase64(base64);
  const text = atob(base64);
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

function paintOn(on: HTMLCanvasElement | null) {
  if (!on || !bitmap) return;
  if (on.width !== bitmap.width) on.width = bitmap.width;
  if (on.height !== bitmap.height) on.height = bitmap.height;
  if ("data" in bitmap) on.getContext("2d")?.putImageData(bitmap, 0, 0);
  else on.getContext("2d")?.drawImage(bitmap, 0, 0);
}

function paint() {
  paintOn(canvas);
  paintOn(mirror);
}

/** The window's parts of a picture's time, as `pumpPictures` timed them: made bytes, decoded; and its size. */
interface Here {
  bytes: number;
  decode: number;
  kilobytes: number;
}

function show(frame: EngineFrame, picture: Picture | null, came = arrived, began = performance.now(), here?: Here) {
  if (bitmap !== picture) letGo(bitmap);
  bitmap = picture;
  const [view, matrix] = [frame.view ?? null, matrixOf(frame.viewProjection)];
  shown = { step: frame.step, width: frame.width, height: frame.height, ms: frame.ms ?? 0, view, matrix };
  const painting = performance.now();
  paint();
  const painted = performance.now() - painting;
  if (canvas) canvas.dataset.step = String(frame.step);
  if (mirror) mirror.dataset.step = String(frame.step);
  counts.drawn++;
  const drawnOn = canvas ?? mirror;
  theCount()?.drew(frame.step, drawnOn ? drawnOn.width * drawnOn.height : 0);
  if (frame.sentAt) {
    ages.push(Date.now() - frame.sentAt + (frame.ms ?? 0));
    if (ages.length > AGES_KEPT) ages.shift();
  }
  const now = performance.now();
  const time: PictureTime = {
    step: frame.step,
    at: now,
    engine: frame.ms ?? 0,
    sent: frame.sentAt ? Math.max(0, came.wall - frame.sentAt) : 0,
    waiting: Math.max(0, began - came.now),
    decoded: now - began,
  };
  pictures.push(time);
  notePicture(partsOf(frame, time, here, painted));
  while (pictures.length && pictures[0]!.at < now - PACE_MS) pictures.shift();
  // One listener that fails (a view going away as the picture arrives) neither keeps the
  // picture from the others nor stops the pictures after it.
  for (const listener of listeners) {
    try {
      listener(shown);
    } catch (e) {
      console.error("A view of the game failed to follow its picture", e);
    }
  }
}

/** Every part of a picture's time this window knows, for the editor's own profile. */
function partsOf(frame: EngineFrame, time: PictureTime, here: Here | undefined, painted: number): PictureParts {
  const took = frame.took;
  const engineOwn = took ? [took.draw, took.read, took.encode, took.text].map((ms) => ms ?? 0) : [];
  return {
    at: time.at,
    step: frame.step,
    kilobytes: here?.kilobytes ?? 0,
    stepped: took?.step ?? null,
    draw: took?.draw ?? null,
    read: took?.read ?? null,
    encode: took?.encode ?? null,
    text: took?.text ?? null,
    // The capture's answer on its way from the engine to the door: what the engine did not time.
    pipe:
      took?.capture != null && took.draw != null
        ? Math.max(0, took.capture - engineOwn.reduce((a, b) => a + b, 0))
        : null,
    engine: time.engine,
    sent: time.sent,
    waiting: time.waiting,
    bytes: here?.bytes ?? null,
    decode: here?.decode ?? null,
    paint: painted,
  };
}

async function pump() {
  decoding = true;
  try {
    await pumpPictures();
  } finally {
    // However the pictures before it went, the next picture offered is decoded and shown:
    // a feed left marked as decoding would take pictures and never show one again.
    decoding = false;
  }
  // A picture of the next game that came while one of the last game's was decoding is shown too.
  if (waiting) void pump();
}

async function pumpPictures() {
  const mine = epoch;
  while (waiting && mine === epoch) {
    const { frame, png } = waiting;
    const came = arrived;
    waiting = null;
    const began = performance.now();
    let picture: Picture | null = null;
    let here: Here;
    try {
      const data = typeof png === "string" ? bytes(png) : png;
      const decoding = performance.now();
      picture = pixelsOf(frame, data);
      // oxlint-disable-next-line no-await-in-loop -- frames are decoded one at a time, in the order they are drawn
      picture ??= await createImageBitmap(new Blob([data], { type: "image/png" }));
      here = { bytes: decoding - began, decode: performance.now() - decoding, kilobytes: data.byteLength / 1024 };
    } catch {
      continue; // not a picture: the next one is shown instead
    }
    if (mine !== epoch) {
      letGo(picture);
      break;
    }
    // Drawn as soon as it is decoded: the screen shows the canvas at its next refresh, and
    // waiting for that refresh here would only make the picture one refresh older.
    show(frame, picture, came, began, here);
  }
}

/**
 * Hands over a picture. It is shown unless a newer one arrives before its turn. `png` is its
 * PNG file as bytes when it came so; else `frame.png` is.
 */
export function offerFrame(frame: EngineFrame, png: Uint8Array<ArrayBuffer> | null = null) {
  counts.offered++;
  arrived = { wall: Date.now(), now: performance.now() };
  theCount()?.picture(
    frame.step,
    png ? png.byteLength : frame.png.length,
    frame.sentAt ?? 0,
    frame.ms ?? 0,
    frame.width,
    frame.height,
    !!frame.same,
  );
  // How far the run kept past this moment goes, and how far a new run has come.
  noteKept(frame);
  reached(frame.step);
  loopSaw(frame);
  // No decoder (a test's document): the picture counts as shown, with nothing to draw.
  if (typeof createImageBitmap !== "function") {
    show(frame, null);
    return;
  }
  // The picture shown already, at a later step: nothing to decode when it is on the canvas.
  if (frame.same && !waiting && !decoding && bitmap) {
    show(frame, bitmap);
    return;
  }
  // Pixels as they came: nothing to decode, so shown now, unless a PNG before them is decoding.
  const raw = png && !decoding ? pixelsOf(frame, png) : null;
  if (raw) {
    lastPng = png!;
    show(frame, raw);
    return;
  }
  if (frame.same && !lastPng) return;
  if (!frame.same) lastPng = png ?? frame.png;
  if (waiting) counts.dropped++;
  waiting = { frame: frame.same ? { ...frame, same: false } : frame, png: lastPng };
  if (!decoding) void pump();
}

/** The Display's canvas, or null when it goes away; the current picture is drawn on a new one. */
export function attachCanvas(element: HTMLCanvasElement | null) {
  canvas = element;
  if (!canvas) return;
  paint();
  if (shown) canvas.dataset.step = String(shown.step);
}

/** The small second view, or null when it goes away; the current picture is drawn on a new one. */
export function attachMirror(element: HTMLCanvasElement | null) {
  mirror = element;
  paintOn(mirror);
  if (mirror && shown) mirror.dataset.step = String(shown.step);
}

/** Called for every picture shown; this is how the step counter follows a playing game. */
export function onShown(listener: (shown: Shown) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const lastShown = (): Shown | null => shown;

/** The canvas the game is drawn on now, when it is on screen and has a picture. */
export const shownCanvas = (): HTMLCanvasElement | null => (shown ? canvas : null);

/** Pictures offered, drawn and dropped since the last reset, and how old the drawn ones were. */
export function feedStats() {
  const sorted = [...ages].sort((a, b) => a - b);
  const at = (q: number) =>
    sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]! : null;
  return { ...counts, medianMs: at(0.5), p95Ms: at(0.95) };
}

/** Another game, or none: nothing of the last one is shown again. */
export function resetFeed() {
  epoch++;
  waiting = null;
  lastPng = "";
  letGo(bitmap);
  bitmap = null;
  shown = null;
  counts.offered = counts.drawn = counts.dropped = 0;
  ages.length = 0;
  pictures.length = 0;
  resetSelfProfile();
  if (canvas) {
    canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    delete canvas.dataset.step;
  }
}

/** The pictures shown in the last `PACE_MS`, oldest first. */
export function recentPictures(now = performance.now()): PictureTime[] {
  return pictures.filter((p) => p.at >= now - PACE_MS);
}

/** The inputs going to the game pass Loop on their way (store.ts sends them): a key ends a run
 *  kept at the step on screen, which while playing is ahead of the store's step. */
export function keysGoing<T>(inputs: T[], step: number): T[] {
  return keysAt(inputs, shown?.step ?? step);
}
