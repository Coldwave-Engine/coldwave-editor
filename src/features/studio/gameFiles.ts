/**
 * The game's files as the assets browser shows them: every file in the game's folder, what
 * kind of thing each is to the game (a sheet, a picture, a tileset, a sound, a font, a
 * scene, a script), what uses it and where that is written, sorted and found by words.
 * Everything here is read from the files themselves (text is truth): the project file, its
 * scenes and its scripts. Nothing here knows the page or the engine.
 */

export type FileKind =
  | "sheet"
  | "picture"
  | "tileset"
  | "sound"
  | "font"
  /** An atlas (`NAME.atlas.toml`): pictures on one page, each a frame with a name. */
  | "atlas"
  /** A model (`.glb`, `.gltf`): meshes of a 3D game. */
  | "model"
  | "scene"
  | "script"
  /** The project file the game opens with. */
  | "project"
  /** A script the project names under `libraries`: required by the others, not run by itself. */
  | "library"
  /** A project file with a recorded run (`replay`): a test of the game. */
  | "test"
  /** A recorded run (`tests/NAME.run`): the input a test plays. */
  | "run";

/** The kinds in the order the browser lists them, with the words for each. */
export const KINDS: readonly [kind: FileKind, plural: string][] = [
  ["sheet", "Sheets"],
  ["atlas", "Atlases"],
  ["picture", "Pictures"],
  ["tileset", "Tilesets"],
  ["sound", "Sounds"],
  ["font", "Fonts"],
  ["model", "Models"],
  ["scene", "Scenes"],
  ["script", "Scripts"],
  ["run", "Recorded runs"],
];

export interface GameFile {
  /** Relative to the game's folder, with forward slashes. */
  path: string;
  name: string;
  /** The folder it is in, relative to the game's folder; "" for the game's own. */
  folder: string;
  size: number;
  /** When it last changed, in milliseconds since 1970; null when not known. */
  changed: number | null;
}

/** A place a file is named: a thing of a scene, a clip or the project file, a script. */
export interface Use {
  /** The file the name is written in, relative to the game's folder. */
  file: string;
  /** From 1. */
  line: number;
  what: "thing" | "clip" | "project" | "script";
  /** The thing's or the clip's name; the script's file name; "" for the project. */
  name: string;
}

const PICTURE = /\.(png|jpe?g|gif|webp|bmp)$/i;
const SOUND = /\.(ogg|wav|mp3|flac)$/i;
const FONT = /\.(ttf|otf|woff2?)$/i;

export const isPicture = (path: string) => PICTURE.test(path);
export const isSound = (path: string) => SOUND.test(path);
export const isFont = (path: string) => FONT.test(path);

/** A file the game reads as a thing of its own (a picture, a sound, a font): what "Not used" is about. */
export const isAsset = (path: string) => isPicture(path) || isSound(path) || isFont(path);

/**
 * An atlas or a model, by its ending: kinds the assets browser shows that Code's list of the
 * game's files does not take (it keeps a top-level atlas with the scenes, as the engine may load one).
 */
export function cookedKind(path: string): "atlas" | "model" | null {
  return /\.atlas\.toml$/i.test(path) ? "atlas" : /\.(glb|gltf)$/i.test(path) ? "model" : null;
}

/** The libraries the project file names (`libraries`), as it writes them. */
export function librariesOf(project: string): string[] {
  const found: string[] = [];
  for (const m of project.matchAll(/^\s*libraries\s*=\s*(\[[^\]]*\]|"[^"]*")/gm))
    for (const name of m[1]!.matchAll(/"([^"]+)"/g)) found.push(name[1]!);
  return [...new Set(found)];
}

/**
 * What the assets browser and the Assets tab make of a kind: a library is a script to them, and
 * the project file and the tests are none of theirs. Code's list of the game's files takes the
 * kind whole.
 */
export function assetKind(kind: FileKind | null): FileKind | null {
  if (kind === "library") return "script";
  return kind === "project" || kind === "test" ? null : kind;
}

/**
 * What a file is to Code's list of the game's files, which never hides one the engine could
 * load: a `.toml` at the game's top that is neither its project file nor a test is a scene
 * even when the project file names none of it, as a script may load it by name (Ballast's
 * rooms are). Everything else is `kindOf`'s answer; what fits no kind is the list's last group.
 * The true answer is the engine's: debug2's `project.refs` will say who loads what.
 */
export function codeKind(path: string, kind: FileKind | null, text = ""): FileKind | null {
  if (kind !== null || !/^[^/]+\.toml$/.test(path)) return kind;
  // A recorded run (`recording = [...]`, the keys of a game played) is what a test plays, not a scene.
  return /^\s*recording\s*=/m.test(text) ? "test" : "scene";
}

/** The scenes the project file names (`scene`, `scenes`), as it writes them. */
export function scenesOf(project: string): string[] {
  const found: string[] = [];
  for (const m of project.matchAll(/^\s*scenes?\s*=\s*(\[[^\]]*\]|"[^"]*")/gm))
    for (const name of m[1]!.matchAll(/"([^"]+)"/g)) found.push(name[1]!);
  return [...new Set(found)];
}

/** The table a line of a TOML file is under: `[crate]` or `[crate.Sprite]` gives "crate". */
function tableAt(lines: readonly string[], at: number): string | null {
  for (let i = at; i >= 0; i--) {
    const m = /^\s*\[([^\]]+)\]\s*(#.*)?$/.exec(lines[i]!);
    if (m) return m[1]!.trim();
  }
  return null;
}

/** Whether a line names `path` as a value: in quotes, as a scene or a script writes a file. */
const names = (line: string, path: string) => line.includes(`"${path}"`) || line.includes(`'${path}'`);

/**
 * Where `path` is named. `texts` holds the files to look in, by their path in the game's
 * folder; `project` is the project file's, `scenes` those that are scenes. A line of a scene
 * is a thing's (the table it is under); of the project file, a clip's (under `[clips]`) or
 * the project's own; of a script, the script's.
 */
export function usesOf(
  path: string,
  texts: Readonly<Record<string, string>>,
  project: string,
  scenes: readonly string[],
): Use[] {
  const uses: Use[] = [];
  for (const [file, text] of Object.entries(texts)) {
    if (file === path) continue;
    const lines = text.split("\n");
    lines.forEach((line, i) => {
      if (/^\s*(#|--)/.test(line) || !names(line, path)) return;
      if (
        file === project ||
        (file.endsWith(".toml") && /^\s*scene\s*=/m.test(text) && tableAt(lines, i) === "input")
      ) {
        const table = tableAt(lines, i);
        const clip = table === "clips" ? /^\s*([\w-]+)\s*=/.exec(line)?.[1] : undefined;
        uses.push(
          clip ? { file, line: i + 1, what: "clip", name: clip } : { file, line: i + 1, what: "project", name: "" },
        );
      } else if (scenes.includes(file)) {
        const table = tableAt(lines, i);
        uses.push({ file, line: i + 1, what: "thing", name: table?.split(".")[0] ?? "" });
      } else if (file.endsWith(".luau")) {
        uses.push({ file, line: i + 1, what: "script", name: file.replace(/^.*\//, "") });
      }
    });
  }
  return uses.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

/**
 * What kind of thing a file is to the game. A picture a tilemap draws from is a tileset; one
 * a clip plays or a sprite cuts a cell from (`src_w`) is a sheet; any other picture is a
 * picture. A scene is one the project names; a script ends in `.luau`, and is a library when
 * the project names it under `libraries`. The project file is the project; another `.toml`
 * with a `replay` (its text in `texts`) is a test. Null: none of these.
 */
export function kindOf(
  path: string,
  texts: Readonly<Record<string, string>>,
  project: string,
  scenes: readonly string[],
): FileKind | null {
  if (/^tests\/[^/]+\.run$/.test(path)) return "run";
  if (path === project) return "project";
  if (path.endsWith(".luau")) return librariesOf(texts[project] ?? "").includes(path) ? "library" : "script";
  if (path.endsWith(".toml") && !scenes.includes(path) && /^\s*replay\s*=/m.test(texts[path] ?? "")) return "test";
  if (scenes.includes(path)) return "scene";
  if (isSound(path)) return "sound";
  if (isFont(path)) return "font";
  if (!isPicture(path)) return null;
  let sheet = false;
  for (const use of usesOf(path, texts, project, scenes)) {
    const line = texts[use.file]!.split("\n")[use.line - 1]!;
    const lines = texts[use.file]!.split("\n");
    const table = tableAt(lines, use.line - 1) ?? "";
    if (/\bTilemap\b/.test(line) || table.endsWith(".Tilemap")) return "tileset";
    if (use.what === "clip" || /\bsrc_w\b/.test(line)) sheet = true;
  }
  return sheet ? "sheet" : "picture";
}

export type SortBy = "changed" | "name" | "kind" | "size";

/** The files in the order asked: the newest first, by name, by kind and then name, the largest first. */
export function sortFiles(
  files: readonly GameFile[],
  by: SortBy,
  kinds: ReadonlyMap<string, FileKind | null>,
): GameFile[] {
  const order = (kind: FileKind | null | undefined) => (kind ? KINDS.findIndex(([k]) => k === kind) : KINDS.length);
  const byName = (a: GameFile, b: GameFile) => a.path.localeCompare(b.path);
  return [...files].sort((a, b) =>
    by === "changed"
      ? (b.changed ?? 0) - (a.changed ?? 0) || byName(a, b)
      : by === "size"
        ? b.size - a.size || byName(a, b)
        : by === "kind"
          ? order(kinds.get(a.path)) - order(kinds.get(b.path)) || byName(a, b)
          : byName(a, b),
  );
}

/** Whether a file answers words: in its path, its kind, or the name of what uses it. */
export function answers(file: GameFile, words: string, kind: FileKind | null, uses: readonly Use[]): boolean {
  const asked = words.trim().toLowerCase();
  if (!asked) return true;
  const said = [
    file.path,
    kind ?? "",
    KINDS.find(([k]) => k === kind)?.[1] ?? "",
    ...uses.map((u) => `${u.name} ${u.file}`),
  ]
    .join("\n")
    .toLowerCase();
  return asked.split(/\s+/).every((word) => said.includes(word));
}

/** A size as a person reads it: 412 bytes, 5 KB, 212 KB, 1.4 MB. */
export function sizeText(bytes: number): string {
  if (bytes < 1000) return bytes === 1 ? "1 byte" : `${bytes} bytes`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/** What the export copies, as the engine counts it: its files and their bytes, as written. */
export type Shipped = { bytes: number; files: readonly { path: string; bytes: number }[] };

/**
 * What a file adds to the game's download: its bytes and the export's, or "out" when the export
 * leaves it out; null while the engine has not counted (or does not count).
 */
export function shipsOf(path: string, shipped: Shipped | null): { used: number; total: number } | "out" | null {
  if (!shipped) return null;
  const file = shipped.files.find((f) => f.path === path);
  return file ? { used: file.bytes, total: shipped.bytes } : "out";
}

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** When, as a person says it: "today 09:05", "yesterday 18:12", else "3 Nov 14:02". */
export function changedText(at: number, now: number): string {
  const when = new Date(at);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const clock = `${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`;
  const days = Math.round((day(new Date(now)) - day(when)) / 86_400_000);
  if (days === 0) return `today ${clock}`;
  if (days === 1) return `yesterday ${clock}`;
  return `${when.getDate()} ${MONTHS[when.getMonth()]} ${clock}`;
}

/** How long a sound is: "0.24 s" under a minute, else "1:12". */
export function lengthText(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(2)} s`;
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * The frames of a sheet laid out in a row, found by the gaps: runs of columns that have a
 * pixel that is not clear, split where a whole column is clear. `rgba` is the picture's
 * pixels, four bytes each.
 */
export function framesByGaps(rgba: ArrayLike<number>, width: number, height: number): { x: number; w: number }[] {
  const frames: { x: number; w: number }[] = [];
  let start = -1;
  for (let x = 0; x <= width; x++) {
    let full = false;
    if (x < width) for (let y = 0; y < height && !full; y++) full = (rgba[(y * width + x) * 4 + 3] ?? 0) > 0;
    if (full && start < 0) start = x;
    else if (!full && start >= 0) {
      frames.push({ x: start, w: x - start });
      start = -1;
    }
  }
  return frames;
}

/** The bands of a sheet's rows that have a pixel that is not clear, split where a whole row is clear. */
export function rowsByGaps(rgba: ArrayLike<number>, width: number, height: number): { y: number; h: number }[] {
  const rows: { y: number; h: number }[] = [];
  let start = -1;
  for (let y = 0; y <= height; y++) {
    let full = false;
    if (y < height) for (let x = 0; x < width && !full; x++) full = (rgba[(y * width + x) * 4 + 3] ?? 0) > 0;
    if (full && start < 0) start = y;
    else if (!full && start >= 0) {
      rows.push({ y: start, h: y - start });
      start = -1;
    }
  }
  return rows;
}

/**
 * The widest equal step along a side of `length` that holds each run of drawn places inside one
 * cell and gives each cell at most one: the frames' pitch. The whole length when fewer than two
 * runs, or when none fits (frames touching across where a cell's edge would be).
 */
export function pitchOf(length: number, runs: readonly { at: number; size: number }[]): number {
  if (runs.length < 2) return length;
  const widest = Math.max(...runs.map((r) => r.size));
  for (let cell = Math.floor(length / runs.length); cell >= widest; cell--) {
    if (length % cell !== 0) continue;
    const at = runs.map((r) => {
      const first = Math.floor(r.at / cell);
      return first === Math.floor((r.at + r.size - 1) / cell) ? first : -1;
    });
    if (at.every((c, i) => c >= 0 && (i === 0 || c > at[i - 1]!))) return cell;
  }
  return length;
}

/**
 * A sheet's cell, found by the gaps between its frames along both sides (G13's "16 × 16 · 6, found
 * by the gaps"): `found` is false when no gap parts them either way, and the cell is the whole sheet.
 */
export function cellByGaps(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
): { w: number; h: number; found: boolean } {
  const w = pitchOf(
    width,
    framesByGaps(rgba, width, height).map((f) => ({ at: f.x, size: f.w })),
  );
  const h = pitchOf(
    height,
    rowsByGaps(rgba, width, height).map((r) => ({ at: r.y, size: r.h })),
  );
  return { w, h, found: w < width || h < height };
}

/** A sheet cut into cells of one size, left to right, then top to bottom; a part cell at an edge is left out. */
export function cutCells(w: number, h: number, cell: { w: number; h: number }) {
  const out: { x: number; y: number; w: number; h: number }[] = [];
  for (let y = 0; y + cell.h <= h; y += cell.h)
    for (let x = 0; x + cell.w <= w; x += cell.w) out.push({ x, y, w: cell.w, h: cell.h });
  return out;
}

/** Of the cells cut, the places (from 0) of those with a pixel that is not clear. */
export function drawnCells(
  rgba: ArrayLike<number>,
  width: number,
  cells: readonly { x: number; y: number; w: number; h: number }[],
): number[] {
  const drawn: number[] = [];
  cells.forEach((c, i) => {
    for (let y = c.y; y < c.y + c.h; y++)
      for (let x = c.x; x < c.x + c.w; x++)
        if ((rgba[(y * width + x) * 4 + 3] ?? 0) > 0) {
          drawn.push(i);
          return;
        }
  });
  return drawn;
}

/** A sound's outline: the loudest sample in each of `bars` equal stretches, from 0 to 1. */
export function wavePeaks(samples: ArrayLike<number>, bars: number): number[] {
  const out: number[] = [];
  const each = samples.length / bars;
  for (let i = 0; i < bars; i++) {
    let most = 0;
    for (let j = Math.floor(i * each); j < Math.floor((i + 1) * each); j++)
      most = Math.max(most, Math.abs(samples[j] ?? 0));
    out.push(Math.min(1, most));
  }
  return out;
}

/** The folders that hold files, each with how many files are in it and under it; the game's own first as "". */
export function folderCounts(files: readonly GameFile[]): Map<string, number> {
  const counts = new Map<string, number>([["", files.length]]);
  for (const file of files) {
    const parts = file.folder ? file.folder.split("/") : [];
    for (let i = 1; i <= parts.length; i++) {
      const folder = parts.slice(0, i).join("/");
      counts.set(folder, (counts.get(folder) ?? 0) + 1);
    }
  }
  return new Map([...counts].sort(([a], [b]) => a.localeCompare(b)));
}

/** What tools keep beside a game's files: a dot-folder or dot-file (.coldwave/, .git/). */
const TOOLS_OWN = /^\./;
/** The engine's exports of the game, in its own folder (`frost export`, ide_engine::EXPORTS). */
export const EXPORTS = "export";

/**
 * Whether a file or folder named `name` under `under` (its folder in the game's, "" at the top)
 * is left out of the game's files: a dot-folder tools keep, and the editor's own output, the
 * export folder at the game's top. A game's files are what the engine would load; nothing is
 * left out by a generic name (a game may own art/target/ or a build/ of its scenes).
 */
export function leftOut(name: string, under: string): boolean {
  return TOOLS_OWN.test(name) || (under === "" && name === EXPORTS);
}
