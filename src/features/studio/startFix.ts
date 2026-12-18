/**
 * A game that did not open, and the one fix its problem has, when it has an honest one (home
 * w6, make 8: "Write art/slime.png"): one word of one line of one file, written as the word the
 * game's folder or the engine names. Two causes have one:
 * - E0401, a file the game names that is not in its folder, where exactly one file there has a
 *   near name, and exactly one line of the game's text writes the missing one;
 * - E0103, a part a scene names that is not declared, where exactly one declared part has a
 *   near name (the engine lists them).
 * Anything else keeps the quiet way to the line. The host writes the line (`engine_fix_line`)
 * as one step that Undo takes back.
 */
import { call, commands } from "@/platform/ipc";
import type { Stop } from "./stop";

/** One word of one line: `from` on line `line` (from 0) of `file` (in the game's folder) becomes `to`. */
export interface StartFix {
  file: string;
  line: number;
  from: string;
  to: string;
}

/** How many letters to change, add or take away to make `a` into `b`. */
export function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}

/** The one name of `names` nearest `word` (two letters at most): none when two are as near, or none is. */
export function nearest(word: string, names: readonly string[]): string | null {
  const near = names
    .filter((name) => name !== word)
    .map((name) => ({ name, by: distance(word.toLowerCase(), name.toLowerCase()) }))
    .filter((one) => one.by <= 2);
  if (near.length === 0) return null;
  const least = Math.min(...near.map((one) => one.by));
  const at = near.filter((one) => one.by === least);
  return at.length === 1 ? at[0]!.name : null;
}

/** E0103: the part the line names and the declared one near it, in the engine's own words. */
export function declaredFix(stop: Stop): StartFix | null {
  if (stop.code !== "E0103" || !stop.name || stop.line === null) return null;
  const named = /uses component `([^`]+)`/.exec(stop.message)?.[1];
  const declared = /Declared components: ([^.]+)\./.exec(stop.message)?.[1]?.split(/,\s*/);
  if (!named || !declared) return null;
  const to = nearest(named, declared);
  return to ? { file: stop.name, line: stop.line, from: named, to } : null;
}

/** The text files of a game that name its files: its project file and scenes. */
const NAMING = /\.toml$/;

/**
 * E0401: the missing file (`stop.name`, as the game names it) and the one file of the game's
 * folder near it, and the one line of the game's text that writes it. `files` are the folder's
 * files, relative to it; `read` reads one of them.
 */
export async function missingFix(
  stop: Stop,
  files: readonly string[],
  read: (file: string) => Promise<string | null>,
): Promise<StartFix | null> {
  const missing = stop.code === "E0401" ? stop.name : null;
  if (!missing || files.includes(missing)) return null;
  const to = nearest(missing, files);
  if (!to) return null;
  const places: { file: string; line: number }[] = [];
  for (const file of files.filter((f) => NAMING.test(f))) {
    // oxlint-disable-next-line no-await-in-loop -- one file read at a time, in order; the loop stops or skips by what each read finds
    const text = await read(file);
    text?.split("\n").forEach((written, line) => {
      const count = written.split(`"${missing}"`).length - 1 + written.split(`'${missing}'`).length - 1;
      for (let i = 0; i < count; i++) places.push({ file, line });
    });
  }
  return places.length === 1 ? { ...places[0]!, from: missing, to } : null;
}

/** The files of the game's folder, relative to it, three folders deep at the most; hidden ones left out. */
export async function folderFiles(root: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (folder: string, under: string, depth: number) => {
    const entries = await call(commands.fsReadDir(folder)).catch(() => []);
    for (const entry of entries) {
      if (entry.hidden || entry.ignored || found.length >= 2000) continue;
      const path = under ? `${under}/${entry.name}` : entry.name;
      // oxlint-disable-next-line no-await-in-loop -- the walk reads one folder at a time, which keeps its load on the host bounded
      if (entry.kind === "dir" && depth < 3) await walk(`${folder}/${entry.name}`, path, depth + 1);
      else if (entry.kind === "file") found.push(path);
    }
  };
  await walk(root, "", 0);
  return found;
}

/** Writes the fix through the host: one step of the undo stack. Returns the step. */
export function writeFix(fix: StartFix): Promise<number> {
  return call(commands.engineFixLine(fix.file, fix.line, fix.from, fix.to));
}
