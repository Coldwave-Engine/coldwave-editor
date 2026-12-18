/**
 * The game's own colours, read from its pictures: every opaque colour of every picture, sheet
 * and tile set the game has, the most used first (at most 32). And a picture's colours against
 * them: how many of its colours are the game's.
 */
import { sheet } from "../sheets";

/** A colour as "#rrggbb". */
const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** The opaque colours of a picture's pixels, with how many pixels each has. */
export function coloursOf(data: Uint8ClampedArray): Map<string, number> {
  const counts = new Map<string, number>();
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3]! < 128) continue;
    const key = hex(data[i]!, data[i + 1]!, data[i + 2]!);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** The most used colours of `counts`, at most `most`. */
export function topColours(counts: Map<string, number>, most = 32): string[] {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, most)
    .map(([colour]) => colour);
}

/** A picture's pixels, read through the editor's own picture reader. */
export async function pixelsOf(path: string): Promise<{ data: Uint8ClampedArray; w: number; h: number } | null> {
  const image = await sheet(path);
  if (!image || typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [image.naturalWidth, image.naturalHeight];
  const pen = canvas.getContext("2d");
  if (!pen) return null;
  pen.drawImage(image, 0, 0);
  return { data: pen.getImageData(0, 0, canvas.width, canvas.height).data, w: canvas.width, h: canvas.height };
}

/** The game's palette: the colours of all these pictures together, the most used first. */
export async function gamePalette(paths: readonly string[]): Promise<string[]> {
  const all = new Map<string, number>();
  for (const path of paths) {
    // oxlint-disable-next-line no-await-in-loop -- one file read at a time, in order; the loop stops or skips by what each read finds
    const pixels = await pixelsOf(path);
    if (!pixels) continue;
    for (const [colour, n] of coloursOf(pixels.data)) all.set(colour, (all.get(colour) ?? 0) + n);
  }
  return topColours(all);
}

/** How many of a picture's colours are in `palette`, of how many it has. */
export function inPalette(colours: Iterable<string>, palette: readonly string[]): { of: number; ours: number } {
  const theirs = [...colours];
  const set = new Set(palette);
  return { of: theirs.length, ours: theirs.filter((c) => set.has(c)).length };
}
