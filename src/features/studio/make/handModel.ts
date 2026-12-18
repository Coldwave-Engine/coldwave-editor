/**
 * Made by hand (Gen frame 13): what a file a person made comes in as, with no connection at all.
 * A sheet is sliced into cells by the gaps between its frames, its frames named, its colours
 * checked against the game's; a sound is measured (length, peak, silence trimmed) and written as
 * a WAV; and the note beside it says it is yours (`by = "hand"`), as the engine reads a note.
 * Every function here is pure: the view and the store read pixels and samples and pass them in.
 */
import { fileKindOf, type MakeKind } from "./makeKinds";

/** The ways a kind comes in by hand: a file chosen or dropped, drawn here, or recorded here. */
export type HandWay = "file" | "draw" | "record";

export function handWays(made: MakeKind): HandWay[] {
  const kind = fileKindOf(made);
  // Poses and styles are no file this engine reads: no way in yet.
  if (kind === null) return [];
  if (kind === "sheet" || kind === "picture" || kind === "tileset") return ["file", "draw"];
  if (kind === "sound") return ["file", "record"];
  return ["file"];
}

/** The file endings a kind is chosen by. */
export function handExtensions(made: MakeKind): string[] {
  const kind = fileKindOf(made);
  if (kind === "sound") return ["wav", "ogg", "mp3", "flac"];
  if (kind === "font") return ["ttf", "otf", "woff", "woff2"];
  if (kind === "model") return ["glb", "gltf", "obj", "fbx"];
  return ["png", "gif", "webp", "bmp", "jpg", "jpeg"];
}

/** One cell of a sheet, in pixels. */
export interface Cell {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The runs of `n` lines (columns or rows) that hold an opaque pixel, as [start, end). */
function runs(n: number, filled: (i: number) => boolean): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= n; i++) {
    const on = i < n && filled(i);
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      out.push([start, i]);
      start = -1;
    }
  }
  return out;
}

/**
 * A sheet sliced by the gaps between its frames: the columns and rows with no opaque pixel part
 * it, and each block that holds one is a cell, in reading order. The cell size is the largest
 * frame's. A picture with no gaps is one cell.
 */
export function sliceByGaps(data: Uint8ClampedArray, w: number, h: number): { cells: Cell[]; cell: [number, number] } {
  const opaque = (x: number, y: number) => data[(y * w + x) * 4 + 3]! >= 128;
  const cols = runs(w, (x) => {
    for (let y = 0; y < h; y++) if (opaque(x, y)) return true;
    return false;
  });
  const rows = runs(h, (y) => {
    for (let x = 0; x < w; x++) if (opaque(x, y)) return true;
    return false;
  });
  const cells: Cell[] = [];
  for (const [y0, y1] of rows)
    for (const [x0, x1] of cols) {
      let any = false;
      for (let y = y0; y < y1 && !any; y++) for (let x = x0; x < x1 && !any; x++) any = opaque(x, y);
      if (any) cells.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
  if (!cells.length) return { cells: [{ x: 0, y: 0, w, h }], cell: [w, h] };
  const cell: [number, number] = [Math.max(...cells.map((c) => c.w)), Math.max(...cells.map((c) => c.h))];
  return { cells, cell };
}

/**
 * The frames' names: the groups said ("walk 4, spit 2") numbered in order, the rest "frame N".
 * Exactly `n` names.
 */
export function frameNames(said: string, n: number): string[] {
  const names: string[] = [];
  for (const group of said.split(/[,·]/)) {
    const m = /^\s*(.*?)\s*(\d+)?\s*$/.exec(group);
    const name = m?.[1]?.trim();
    if (!name) continue;
    const count = m?.[2] ? Number(m[2]) : 1;
    for (let i = 1; i <= count && names.length < n; i++) names.push(count === 1 ? name : `${name} ${i}`);
  }
  while (names.length < n) names.push(`frame ${names.length + 1}`);
  return names.slice(0, n);
}

/** A colour as "#rrggbb". */
const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** A picture's opaque colours against the game's: which are the game's, and which are not. */
export function checkColours(
  data: Uint8ClampedArray,
  palette: readonly string[],
): { colours: string[]; ours: number; others: string[] } {
  const seen = new Set<string>();
  for (let i = 0; i + 3 < data.length; i += 4)
    if (data[i + 3]! >= 128) seen.add(hex(data[i]!, data[i + 1]!, data[i + 2]!));
  const game = new Set(palette);
  const colours = [...seen].sort();
  const others = colours.filter((c) => !game.has(c));
  return { colours, ours: colours.length - others.length, others };
}

/** A sound's facts: its length in seconds, its peak (0 to 1), and the silence trimmed off its ends. */
export function soundFacts(samples: Float32Array, rate: number, quiet = 0.01) {
  let first = 0;
  let last = samples.length;
  while (first < last && Math.abs(samples[first]!) < quiet) first++;
  while (last > first && Math.abs(samples[last - 1]!) < quiet) last--;
  let peak = 0;
  for (let i = first; i < last; i++) peak = Math.max(peak, Math.abs(samples[i]!));
  return {
    seconds: (last - first) / rate,
    peak,
    trimmed: (samples.length - (last - first)) / rate,
    samples: samples.subarray(first, last),
  };
}

/** Mono samples as a 16-bit PCM WAV file. */
export function wavOf(samples: Float32Array, rate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytes;
}

/** How a file made by hand came: drawn here, recorded here, or from a file of the person's. */
export interface HandMade {
  /** "drawn here", "recorded here", or where the file was ("~/Desktop"). */
  made: string;
  cell: [number, number] | null;
  frames: string[];
  colours: string[];
  kept: string;
  came: string;
}

const quoted = (text: string) => JSON.stringify(text);

/** The note beside a file made by hand: it is yours, how it came, its cells, frames and colours. */
export function handNote(note: HandMade): string {
  const list = (items: readonly string[]) => `[${items.map(quoted).join(", ")}]`;
  const lines = [
    "# Written by the editor when you kept a file made by hand: it is yours.",
    'by = "hand"',
    `made = ${quoted(note.made)}`,
  ];
  if (note.cell) lines.push(`cell = [${note.cell[0]}, ${note.cell[1]}]`);
  if (note.frames.length) lines.push(`frames = ${list(note.frames)}`);
  if (note.colours.length) lines.push(`colours = ${list(note.colours)}`);
  lines.push(`kept = ${quoted(note.kept)}`, `came = ${quoted(note.came)}`);
  return `${lines.join("\n")}\n`;
}

/** A file's hash in the form the engine answers it: `sha256:` and 64 hex digits. */
export async function hashOf(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return `sha256:${[...digest].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** The person's clock, as notes write it: `2026-11-27T09:14:00`. */
export function clockNow(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}T${now.toTimeString().slice(0, 8)}`;
}

/**
 * The inks a drawing starts with when the game has no pictures yet, so no colours of its own:
 * black, white and six plain colours. A game with pictures draws in its own colours.
 */
export const FIRST_INKS: readonly string[] = [
  "#1a1c2c",
  "#f4f4f4",
  "#b13e53",
  "#ef7d57",
  "#ffcd75",
  "#38b764",
  "#3b5dc9",
  "#73eff7",
];

/**
 * The frames' names as groups of cells, from 0: "walk 4, spit 2" over six cells is walk 0–3 and
 * spit 4–5. Cells no group names are "frame" groups; none said, all are one group of frames.
 */
export function frameGroups(said: string, n: number): { name: string; from: number; to: number }[] {
  const groups: { name: string; from: number; to: number }[] = [];
  let at = 0;
  for (const group of said.split(/[,·]/)) {
    const m = /^\s*(.*?)\s*(\d+)?\s*$/.exec(group);
    const name = m?.[1]?.trim();
    if (!name || at >= n) continue;
    const count = Math.min(m?.[2] ? Number(m[2]) : 1, n - at);
    groups.push({ name, from: at, to: at + count - 1 });
    at += count;
  }
  if (at < n) groups.push({ name: "frame", from: at, to: n - 1 });
  return groups;
}
