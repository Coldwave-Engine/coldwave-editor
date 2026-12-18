/**
 * What a folded part says at its head's end, as the frame's: words a person reads, made of
 * what the part's fields mean, never its raw values in a row ("0 · 0 · false") nor its
 * fields by their raw names ("Alpha 1"). The place names what it holds, a picture its file,
 * its frames and their size; every other part of the engine's has its words in `partWords`.
 * A part says what it is, never a flag of the moment the engine has not yet worked out. Only
 * a part of the game's own says each value by its name, in the words its field is labelled with.
 */
import { tx } from "@/platform/i18n";
import type { EngineComponent, EngineComponentValues } from "@/platform/ipc";
import { plainName } from "./groups";
import { fieldKind, fieldText } from "./model";
import { engineWords, fileOf, numberOf, textOf, type Fields } from "./partWords";

/** A picture file's size in pixels, once it has been read. */
export interface SheetSize {
  w: number;
  h: number;
}

/**
 * What is known beyond the part's own values: its picture's size once read, and whether the
 * game has stepped. Before the first step the engine has worked out nothing it writes itself
 * (a walker's `grounded` is false on the floor), so a part says no such thing until then.
 */
export interface Known {
  sheet?: SheetSize | null;
  stepped?: boolean;
  /** How many parts the cook makes of a model. */
  parts?: number | null;
}

/**
 * The part of its picture a sprite shows, in the picture's pixels: `src_x`, `src_y`, and
 * `src_w` and `src_h`, where 0 is everything to the right and everything below. Without the
 * picture's size a 0 cannot be told: null then.
 */
export function spriteCut(
  values: EngineComponentValues,
  sheet: SheetSize | null,
): [number, number, number, number] | null {
  const of: Fields = (name) => values.fields.find((f) => f.name === name)?.value;
  const [x, y] = [numberOf(of("src_x")), numberOf(of("src_y"))];
  const w = numberOf(of("src_w")) || (sheet ? sheet.w - x : 0);
  const h = numberOf(of("src_h")) || (sheet ? sheet.h - y : 0);
  return w > 0 && h > 0 ? [x, y, w, h] : null;
}

/**
 * How a cut of `w` by `h` art pixels is drawn in a square box of `box`: `scale` box pixels to
 * an art pixel. The largest whole scale that fits, so every art pixel is as wide as the next;
 * a cut larger than the box is made smaller to fit, and is smoothed unless each box pixel
 * then takes a whole number of art pixels.
 */
export function frameFit(w: number, h: number, box: number): { scale: number; smooth: boolean } {
  const longest = Math.max(w, h);
  if (longest <= box) return { scale: Math.floor(box / longest), smooth: false };
  return { scale: box / longest, smooth: !Number.isInteger(longest / box) };
}

/**
 * How many frames a sheet holds of a cut, when that is known: the sheet is one row or one
 * column of the cut, whole, and the cut lies on a frame's edge. The engine names no frames
 * for a plain picture, so on any other sheet (many rows, or cuts of many sizes side by side)
 * the count is not known, and null says so.
 */
export function stripFrames(cut: readonly [number, number, number, number], sheet: SheetSize): number | null {
  const [x, y, w, h] = cut;
  if (sheet.h === h && y === 0 && sheet.w % w === 0 && x % w === 0) return sheet.w / w;
  if (sheet.w === w && x === 0 && sheet.h % h === 0 && y % h === 0) return sheet.h / h;
  return null;
}

/**
 * "8 frames · 16 × 24": the frames a strip holds of the thing's cut, and the cut's size. The
 * size alone when the frames are not known (the picture not read yet, or no strip of the
 * cut); "" when the cut is not known either.
 */
export function framesSay(values: EngineComponentValues, sheet: SheetSize | null): string {
  const cut = spriteCut(values, sheet);
  if (!cut) return "";
  const size = `${cut[2]} × ${cut[3]}`;
  const count = sheet ? stripFrames(cut, sheet) : null;
  if (count === null) return size;
  return `${count === 1 ? tx("1 frame") : tx`${count} frames`} · ${size}`;
}

/** The place: what it holds, by name. In 2D that is the position; a 3D one turns and scales too. */
function placeSays(values: EngineComponentValues): string {
  const has = (...names: string[]) => values.fields.some((f) => names.includes(f.name));
  return [
    // A 3D thing's, in the depth frame's words: "place, turn, size".
    has("z") ? tx("place") : has("x", "y") && tx("position"),
    has("qx", "qy", "qz", "qw", "angle") && tx("turn"),
    has("sx", "sy", "sz") && tx("size"),
  ]
    .filter(Boolean)
    .join(", ");
}

/** A car: which wheels the engine turns, how many it has, and the most it steers. */
function carClauses(of: Fields): string[] {
  const [drive, turns] = [textOf(of("drive")), of("steer")];
  const steer = turns ? fieldText(turns) : "";
  // Four: the engine's `Vehicle` is a car on four wheels, and has no field for another count.
  return [drive && tx`${drive} drive`, tx("4 wheels"), steer && tx`${steer}° steer`].filter(Boolean) as string[];
}

/**
 * A folded part's words as clauses, the most telling first: a head too narrow for all of
 * them shows as many as fit, whole. None for a marker, which has no fields.
 */
export function partClauses(values: EngineComponentValues, schema?: EngineComponent, known: Known = {}): string[] {
  const of: Fields = (name) => values.fields.find((f) => f.name === name)?.value;
  const part = values.component;
  // A part the game declares is the game's, whatever it is called.
  if (!schema?.declared) {
    if (part === "Transform") return [placeSays(values)].filter(Boolean);
    if (part === "Sprite") {
      const image = textOf(of("image"));
      if (!image) return [tx("no picture")];
      const frame = textOf(of("frame"));
      // An atlas's frame goes by its name; a plain picture's by its cut.
      return [fileOf(image), frame ? tx`frame ${frame}` : framesSay(values, known.sheet ?? null)].filter(Boolean);
    }
    if (part === "Vehicle") return carClauses(of);
    const words = engineWords(part, of, known.stepped === true, known.parts);
    if (words) return words;
  }
  // The game's own: each value by its field's label ("Lives 3"), a yes-or-no as the word, a colour as its hex.
  return values.fields.map((f) => {
    const declared = schema?.fields.find((s) => s.name === f.name);
    const kind = declared ? fieldKind(declared.ty, declared.role, part, f.name) : undefined;
    const value = f.value.kind === "bool" ? (f.value.value ? tx("yes") : tx("no")) : fieldText(f.value, kind);
    return `${plainName(f.name)} ${value}`.trim();
  });
}

/** The clauses as one line: "hero.png · 8 frames · 16 × 24". */
export function partSays(values: EngineComponentValues, schema?: EngineComponent, known: Known = {}): string {
  return partClauses(values, schema, known).join(" · ");
}
