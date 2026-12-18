/** Pure parts of the Studio workspace: field typing, picking and which saved files matter. */
import type { EngineComponentValues, EngineValue } from "@/platform/ipc";

export const DISPLAY_KIND = "studio.display";
export const DISPLAY_KEY = "studio.display";
export const SCENE_WINDOW = "studio.scene";
export const INSPECTOR_WINDOW = "studio.inspector";
/** The game docked beside the files, in the Code layout. */
export const GAME_WINDOW = "studio.game";
/** Code's first column in a game: the game's files by what they are (CodeFiles). */
export const FILES_WINDOW = "studio.files";
/** The built-in Agents tool window, docked under the Inspector in the Studio layout. */
export const AGENTS_WINDOW = "agents";
export const PROJECT_CONTEXT = "studio.project";
export const LAYOUT_CONTEXT = "studio.layout";
/** Marks an element whose keystrokes are its own while it carries the attribute. */
export const OWN_KEYS = "data-studio-keys";

export type FieldKind = "int" | "float" | "bool" | "text" | "lines" | "color" | "image" | "unit" | "unknown";

/** The role the engine gives a text field that holds the name of another thing. */
export const ENTITY_ROLE = "entity";
/** The role the engine gives a whole-number field that holds a colour as 0xRRGGBB. */
const COLOR_ROLE = "color";

/** The engine's own text fields that name a picture file, relative to the project folder. */
const IMAGE_FIELDS: Readonly<Record<string, readonly string[]>> = {
  Sprite: ["image"],
  Tilemap: ["image"],
};

/** The engine's own text fields that hold several lines. */
const LINES_FIELDS: Readonly<Record<string, readonly string[]>> = {
  Tilemap: ["rows"],
};

/** The engine's own number fields that run from 0 to 1. */
const UNIT_FIELDS: Readonly<Record<string, readonly string[]>> = {
  Opacity: ["alpha"],
};

const listed = (table: Readonly<Record<string, readonly string[]>>, component?: string, field?: string) =>
  Boolean(component && field && table[component]?.includes(field));

/**
 * How a field is edited, from the engine's type name and the role its schema gives the
 * field: a colour is whatever the engine says is one, in its own components or a game's,
 * never a guess from the field's name.
 */
export function fieldKind(ty: string, role?: string | null, component?: string, field?: string): FieldKind {
  if (ty === "bool") return "bool";
  if (/^[iu](8|16|32|64)$/.test(ty)) return role === COLOR_ROLE ? "color" : "int";
  if (/^f(32|64)$/.test(ty)) return listed(UNIT_FIELDS, component, field) ? "unit" : "float";
  if (ty === "str" || ty === "string") {
    if (listed(LINES_FIELDS, component, field)) return "lines";
    return listed(IMAGE_FIELDS, component, field) ? "image" : "text";
  }
  return "unknown";
}

/** The reach the engine declares for a number, when it declares one. */
export type Reach = { min: number | null; max: number | null; step: number | null };

/** The most whole numbers offered side by side; a longer run is a slider. */
export const MOST_CHOICES = 6;

/**
 * What a number is set with. Only what the engine declares decides: a whole number with a
 * few values is a choice among them, a number with both ends is a slider, and anything else
 * is a plain field (a slider with made-up ends says something nobody declared).
 */
export function controlOf(kind: FieldKind, reach: Reach | null | undefined): "choice" | "slider" | "field" {
  if (kind === "unit") return "slider";
  if ((kind !== "int" && kind !== "float") || !reach || reach.min === null || reach.max === null) return "field";
  if (!(reach.max > reach.min)) return "field";
  if (kind === "int" && reach.max - reach.min < MOST_CHOICES && (reach.step ?? 1) === 1) return "choice";
  return "slider";
}

/** A colour number as `#rrggbb`. */
export function colorToHex(color: number): string {
  const n = Math.max(0, Math.min(0xffffff, Math.trunc(color)));
  return `#${n.toString(16).padStart(6, "0")}`;
}

/** `#rrggbb`, `rrggbb` or `#rgb` as the engine's colour number; null for anything else. */
export function hexToColor(text: string): number | null {
  const t = text.trim().replace(/^#/, "");
  if (/^[0-9a-f]{6}$/i.test(t)) return Number.parseInt(t, 16);
  if (/^[0-9a-f]{3}$/i.test(t)) return Number.parseInt(t.replace(/./g, "$&$&"), 16);
  return null;
}

/**
 * A number field dragged `dx` pixels from `start`: one whole number every 4 pixels, or a
 * tenth a pixel for a fraction; `fine` (Shift) moves a tenth as fast.
 */
export function scrubValue(kind: "int" | "float", start: number, dx: number, fine: boolean): number {
  if (kind === "int") return start + Math.round(dx / (fine ? 16 : 4));
  const step = fine ? 0.01 : 0.1;
  return Math.round((start + dx * step) * 1000) / 1000;
}

export type Parsed = { ok: true; value: EngineValue } | { ok: false; message: string };

/**
 * What typing `text` into a field of type `ty` sends. A whole-number field takes whole
 * numbers only: the engine refuses a fraction there, so it is refused before it is sent.
 */
/**
 * A number typed as a sum: `120+16`, `(4+2)*8`, and, starting with an operator, a sum on
 * the value now (`*2`, `/3`, `+=16`, `-=5`; `+16` and `-5` are plain numbers).
 * NaN for anything else.
 */
export function sumOf(text: string, now?: number | null): number {
  let s = text.replace(/\s+/g, "");
  if (s === "") return Number.NaN;
  if (now !== undefined && now !== null) {
    if (/^[*/]/.test(s)) s = `(${now})${s}`;
    else if (/^[-+]=/.test(s)) s = `(${now})${s[0]}${s.slice(2)}`;
  }
  let at = 0;
  const number = (): number => {
    const m = /^(\d+\.?\d*([eE][-+]?\d+)?|\.\d+)/.exec(s.slice(at));
    if (!m) return Number.NaN;
    at += m[0].length;
    return Number(m[0]);
  };
  const factor = (): number => {
    if (s[at] === "-" || s[at] === "+") return s[at++] === "-" ? -factor() : factor();
    if (s[at] === "(") {
      at++;
      const inner = sum();
      if (s[at++] !== ")") return Number.NaN;
      return inner;
    }
    return number();
  };
  const product = (): number => {
    let left = factor();
    while (s[at] === "*" || s[at] === "/") left = s[at++] === "*" ? left * factor() : left / factor();
    return left;
  };
  const sum = (): number => {
    let left = product();
    while (s[at] === "+" || s[at] === "-") left = s[at++] === "+" ? left + product() : left - product();
    return left;
  };
  const result = sum();
  return at === s.length ? result : Number.NaN;
}

/** `now`: the number the field holds, for a sum typed on it (`*2`). */
export function parseField(ty: string, text: string, role?: string | null, now?: number | null): Parsed {
  const kind = fieldKind(ty, role);
  if (kind === "text" || kind === "image" || kind === "unknown")
    return { ok: true, value: { kind: "text", value: text } };
  if (kind === "color") {
    const color = hexToColor(text);
    return color === null
      ? { ok: false, message: "Enter a colour like #f2364b" }
      : { ok: true, value: { kind: "int", value: color } };
  }
  if (kind === "bool") {
    const t = text.trim().toLowerCase();
    if (t === "true" || t === "false") return { ok: true, value: { kind: "bool", value: t === "true" } };
    return { ok: false, message: "Enter true or false" };
  }
  const t = text.trim();
  const plain = t === "" ? Number.NaN : Number(t);
  const summed = Number.isFinite(plain) ? plain : sumOf(t, now);
  if (!Number.isFinite(summed)) return { ok: false, message: "Enter a number" };
  if (kind === "int") {
    // A sum on a whole number gives a whole number; a fraction typed as such is refused.
    if (!Number.isInteger(summed) && Number.isFinite(plain)) return { ok: false, message: "Enter a whole number" };
    return { ok: true, value: { kind: "int", value: Math.round(summed) } };
  }
  // No tail of noise from a sum (0.1+0.2).
  return { ok: true, value: { kind: "number", value: Number.isFinite(plain) ? plain : Number(summed.toFixed(6)) } };
}

/** A value as the field shows it. */
export function fieldText(value: EngineValue, kind?: FieldKind): string {
  if (kind === "color" && value.kind === "int") return colorToHex(value.value);
  if (value.kind === "number") return value.value === null ? "" : formatNumber(value.value);
  return String(value.value);
}

/** A thing's place: Transform x and y, which the editor writes with one decimal ("84.0"). */
export const isPlace = (component: string | null | undefined, field: string | null | undefined) =>
  component === "Transform" && (field === "x" || field === "y");

/** A value as the editor shows it: a place with one decimal, everything else as `fieldText` says. */
export function shownText(value: EngineValue, kind: FieldKind | undefined, component?: string, field?: string): string {
  if (isPlace(component, field) && value.kind === "number" && value.value !== null) return value.value.toFixed(1);
  return fieldText(value, kind);
}

function formatNumber(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return String(Math.round(n * 1000) / 1000);
}

export function sameValue(a: EngineValue, b: EngineValue): boolean {
  if (a.kind === "text" || b.kind === "text" || a.kind === "bool" || b.kind === "bool") {
    return a.kind === b.kind && a.value === b.value;
  }
  return a.value === b.value;
}

/** A box by its middle and size: on the frame (frame units, y up) unless said to be in the world. */
export interface EntityBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The game's camera: the world point at the middle of the frame, and the zoom about it. */
export interface View {
  x: number;
  y: number;
  zoom: number;
}

function field(values: EngineComponentValues[], component: string, name: string): EngineValue | null {
  return values.find((c) => c.component === component)?.fields.find((f) => f.name === name)?.value ?? null;
}

export function numberField(values: EngineComponentValues[], component: string, name: string): number | null {
  const value = field(values, component, name);
  if (!value || (value.kind !== "int" && value.kind !== "number")) return null;
  return value.value;
}

/** The view of an entity that is a camera (a `Camera` with a `Transform`); null for any other. */
export function cameraView(values: EngineComponentValues[]): View | null {
  const x = numberField(values, "Transform", "x");
  const y = numberField(values, "Transform", "y");
  const zoom = numberField(values, "Camera", "zoom");
  if (x === null || y === null || zoom === null) return null;
  // The engine reads a zoom that is not above 0 as 1.
  return { x, y, zoom: zoom > 0 ? zoom : 1 };
}

/**
 * The world point at the middle of the game's view: the picture's point under the stage's
 * centre (the lens moves the picture's centre by `x`, `y` stage pixels), through the camera.
 */
export function viewCentre(
  lens: { zoom: number; x: number; y: number },
  fitted: Size,
  frame: Size,
  view: View | null,
): { x: number; y: number } {
  const across = 0.5 - lens.x / (fitted.width * lens.zoom);
  const down = 0.5 - lens.y / (fitted.height * lens.zoom);
  const [fx, fy] = [across * frame.width, (1 - down) * frame.height];
  if (!view) return { x: fx, y: fy };
  return { x: (fx - frame.width / 2) / view.zoom + view.x, y: (fy - frame.height / 2) / view.zoom + view.y };
}

/** A box of the world in frame units, through the camera; as it is with no camera. */
export function boxOnFrame(box: EntityBox, view: View | null, frame: Size): EntityBox {
  if (!view) return box;
  return {
    ...box,
    x: (box.x - view.x) * view.zoom + frame.width / 2,
    y: (box.y - view.y) * view.zoom + frame.height / 2,
    w: box.w * view.zoom,
    h: box.h * view.zoom,
  };
}

export interface Size {
  width: number;
  height: number;
}

/** Where a picture of `frame` size sits when letterboxed inside `box`. */
export function letterbox(box: Size, frame: Size): { left: number; top: number; width: number; height: number } {
  if (!frame.width || !frame.height || !box.width || !box.height) return { left: 0, top: 0, width: 0, height: 0 };
  const scale = Math.min(box.width / frame.width, box.height / frame.height);
  const width = frame.width * scale;
  const height = frame.height * scale;
  return { left: (box.width - width) / 2, top: (box.height - height) / 2, width, height };
}

/**
 * A point of the Display (pixels from its top left) in game units (origin bottom left, y
 * up, one unit a picture pixel); null in the bars around the picture.
 */
export function displayToGame(box: Size, frame: Size, px: number, py: number): { x: number; y: number } | null {
  const shown = letterbox(box, frame);
  if (!shown.width) return null;
  const u = (px - shown.left) / shown.width;
  const v = (py - shown.top) / shown.height;
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;
  return { x: u * frame.width, y: (1 - v) * frame.height };
}

/** A box in frame units as percentages of the picture (left, top, width, height). */
export function boxOnPicture(
  box: EntityBox,
  frame: Size,
): { left: number; top: number; width: number; height: number } {
  return {
    left: ((box.x - box.w / 2) / frame.width) * 100,
    top: (1 - (box.y + box.h / 2) / frame.height) * 100,
    width: (box.w / frame.width) * 100,
    height: (box.h / frame.height) * 100,
  };
}

const normal = (path: string) => path.replace(/\\/g, "/");

/** The folder of the project file. */
export function projectFolder(projectFile: string): string {
  const p = normal(projectFile);
  const cut = p.lastIndexOf("/");
  return cut < 0 ? "" : p.slice(0, cut);
}

/** `path` relative to `folder`, or null when it is outside. */
export function relativeTo(folder: string, path: string): string | null {
  const f = normal(folder).replace(/\/+$/, "");
  const p = normal(path);
  return p.startsWith(`${f}/`) ? p.slice(f.length + 1) : null;
}

/** A file the game names relative to its project folder, as a full path; null for an empty name. */
export function projectPath(projectFile: string, name: string): string | null {
  const rel = normal(name).replace(/^\.?\/+/, "");
  return rel ? `${projectFolder(projectFile)}/${rel}` : null;
}

/** The scene file a project file names (`scene = "demo.toml"`), relative to its folder. */
export function sceneFile(gameToml: string): string | null {
  const m = /^\s*scene\s*=\s*(?:"([^"]*)"|'([^']*)')/m.exec(gameToml);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

/**
 * What a place or a size is rounded to while snapping: the project's `[physics] unit`, the
 * size of one cell of its world, else 1.
 */
export function snapUnit(gameToml: string): number {
  const table = /^\s*\[physics\]\s*$([\s\S]*?)(?=^\s*\[|(?![\s\S]))/m.exec(gameToml)?.[1] ?? "";
  const unit = Number(/^\s*unit\s*=\s*([0-9.]+)/m.exec(table)?.[1]);
  return Number.isFinite(unit) && unit > 0 ? unit : 1;
}

/** `n` on the nearest multiple of `unit`. */
export function snapped(n: number, unit: number): number {
  return Math.round(n / unit) * unit + 0;
}

export type SavedFile = { kind: "script"; name: string } | { kind: "scene" } | null;

/** What a changed file means to the running game. */
export function savedFile(
  path: string,
  game: { project: string; scripts: readonly string[]; scene: string | null },
): SavedFile {
  const rel = relativeTo(projectFolder(game.project), path);
  if (rel === null) return null;
  if (rel === "game.toml" || (game.scene !== null && rel === normal(game.scene))) return { kind: "scene" };
  const script = game.scripts.find((s) => normal(s) === rel);
  return script ? { kind: "script", name: script } : null;
}

/** The text of a failure, as the engine wrote it (it starts with the engine's code). */
export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object" && "message" in e && typeof e.message === "string") return e.message;
  return String(e);
}

/**
 * The engine's answer for a thing that is no longer in the game (E0414): its scene was
 * replaced (a room changed) or a script removed it. Reading the picked thing then is not a
 * stop of the game: the thing is picked again by its name in the new scene, or let go.
 */
export function goneWithItsScene(e: unknown): boolean {
  return errorText(e).includes("E0414");
}

/** The end of the timeline: the first of 600, 1200, 2400… steps the game has not passed. */
export function timelineEnd(step: number): number {
  let end = 600;
  while (end <= step) end *= 2;
  return end;
}
