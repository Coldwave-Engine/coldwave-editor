/**
 * `Tints` (r289): a colour for each named material of a thing's model, written as the engine
 * reads it, `list = "wax_seal = 0xff3020, #2 = 0x2050ff"`. A material is its name in the file
 * (bare, or in double quotes) or `#` and its place from 0; a colour is `0xRRGGBB`. The engine
 * says what is wrong with a list (E0483); these only read and write the text the editor shows.
 */

/** One tint of the list: the material as written (`wax_seal`, `#2`), and its colour. */
export interface Tint {
  material: string;
  color: number;
}

/** The tints a list says, in its order; an entry the editor cannot read is left out of the rows. */
export function readTints(list: string): Tint[] {
  const out: Tint[] = [];
  for (const entry of splitEntries(list)) {
    const at = entry.lastIndexOf("=");
    if (at < 0) continue;
    const material = unquote(entry.slice(0, at).trim());
    const color = /^0x([0-9a-f]{6})$/i.exec(entry.slice(at + 1).trim());
    if (!material || !color) continue;
    out.push({ material, color: parseInt(color[1]!, 16) });
  }
  return out;
}

/** The list as the engine reads it: each `material = 0xRRGGBB`, parted by commas. */
export function writeTints(tints: readonly Tint[]): string {
  return tints
    .map(({ material, color }) => `${quoted(material)} = 0x${color.toString(16).padStart(6, "0")}`)
    .join(", ");
}

/** The list with one material's colour set (added at its end when it had none), or taken out (`null`). */
export function withTint(list: string, material: string, color: number | null): string {
  const tints = readTints(list);
  const at = tints.findIndex((t) => t.material === material);
  if (color === null) return writeTints(tints.filter((_, i) => i !== at));
  if (at >= 0) tints[at] = { material, color };
  else tints.push({ material, color });
  return writeTints(tints);
}

/**
 * How a material of the model is written in the list: its name, or `#N` where the file names
 * none (the engine's cook calls such a one "material N", N its place in the file).
 */
export function tintKey(material: string): string {
  const unnamed = /^material (\d+)$/.exec(material);
  return unnamed ? `#${unnamed[1]}` : material;
}

/** A name with a space, a comma, an `=` or a quote is written in double quotes. */
function quoted(material: string): string {
  return /^#\d+$/.test(material) || /^[^\s,="]+$/.test(material) ? material : `"${material.replace(/"/g, "")}"`;
}

function unquote(text: string): string {
  return text.length >= 2 && text.startsWith('"') && text.endsWith('"') ? text.slice(1, -1) : text;
}

/** The list's entries: commas part them, except inside double quotes; a last comma is allowed. */
function splitEntries(list: string): string[] {
  const out: string[] = [];
  let now = "";
  let inside = false;
  for (const ch of list) {
    if (ch === '"') inside = !inside;
    if (ch === "," && !inside) {
      out.push(now);
      now = "";
    } else now += ch;
  }
  out.push(now);
  return out.map((e) => e.trim()).filter(Boolean);
}
