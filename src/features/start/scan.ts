/**
 * Your games where they are: the start screen looks for games in the folders a person keeps
 * work in (~/Documents/Coldwave, ~/Games, ~/Documents, ~/Documents/github, ~/Desktop, ~/Developer, ~/Projects and
 * the games folder the engine's settings name), a few levels down, past what is never a game's
 * (hidden folders, a tool's or a download's, Library). Whether a folder is a game is the engine
 * door's answer (`engine_project_files`: a TOML file at its top whose `scene` is a string), the
 * one rule for it; nothing here guesses from a name. The walk is bounded (levels, folders and
 * seconds), runs on the host's threads while the screen stays live, is kept between runs of the
 * app and asked again on request. Nothing it reads leaves this computer.
 */
import { create } from "zustand";
import { call, commands, isTauri, type EngineProjectFiles } from "@/platform/ipc";

/** One game found on disk. */
export interface FoundGame {
  /** Its folder, as the host writes it. */
  path: string;
  /** The game's title, as its project file names it; its folder's name when it names none. */
  name: string;
  /** The project file it opens with: `game.toml`. */
  file: string;
  space: string;
  scenes: number;
  /** When its project file last changed, in milliseconds; null when the host did not say. */
  changedAtMs: number | null;
  /** Its own picture: the file `[export] icon` names, as the host writes its path. */
  icon: string | null;
}

/** What a folder holds, as the host lists it. */
interface Entry {
  name: string;
  path: string;
  kind: string;
  mtimeMs?: number | null;
}

/** What the walk asks of the host; the start screen's is the editor's own commands. */
export interface ScanIo {
  list(path: string): Promise<Entry[]>;
  project(path: string): Promise<EngineProjectFiles | null>;
  read(path: string): Promise<string>;
  now(): number;
}

/** How far the walk goes: levels under each place, folders asked, seconds, and asks at once. */
export const LIMITS = { depth: 3, folders: 4000, ms: 5000, parallel: 8 };

/** The places looked in, under the home folder, in the order they are walked. */
export const PLACES = [
  "Documents/Coldwave",
  "Games",
  "Documents/github",
  "Developer",
  "Projects",
  "Desktop",
  "Documents",
];

/** Folders never a game's, in any case of letters; hidden ones (`.git`, `.cache`) are skipped too. */
const NOT_GAMES = new Set([
  "node_modules",
  "target",
  "build",
  "dist",
  "downloads",
  "bin",
  "obj",
  "library",
  "vendor",
  "pods",
  "deriveddata",
  "venv",
  "__pycache__",
  "applications",
]);

export const skipped = (name: string) => name.startsWith(".") || NOT_GAMES.has(name.toLowerCase());

/**
 * A folder that is a Rust workspace (`Cargo.toml` beside `crates/`) and no game: the engine's
 * own checkout or the editor's, whose fixtures, demos and benches are their tests, not the
 * person's games. Nothing under it is looked at.
 */
export const sourceCheckout = (entries: readonly Pick<Entry, "name" | "kind">[]) =>
  entries.some((e) => e.name === "Cargo.toml" && e.kind !== "dir") &&
  entries.some((e) => e.name === "crates" && e.kind === "dir");

/** What a project file says of itself: its title and its icon, read from its own tables. */
export function projectNames(text: string): { title: string | null; icon: string | null } {
  // Keys before the first table are the project's own; `[web] title` names a page, not the game.
  const tables = text.split(/^\s*(?=\[)/m);
  const head = /^\s*\[/.test(tables[0] ?? "") ? "" : (tables[0] ?? "");
  const title = /^\s*title\s*=\s*"([^"\n]*)"/m.exec(head)?.[1]?.trim() || null;
  const exported = tables.find((t) => /^\[export\]\s*(#.*)?$/m.test(t.split("\n")[0] ?? "")) ?? "";
  const icon = /^\s*icon\s*=\s*"([^"\n]+)"/m.exec(exported)?.[1]?.trim() || null;
  return { title, icon };
}

/** The last part of a host path, whatever its separator. */
const lastPart = (path: string) =>
  path
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop() ?? path;

/** The result of one walk: the games, and whether a limit stopped it before it was done. */
export interface Scan {
  games: FoundGame[];
  cut: boolean;
}

/**
 * The games under `roots`, each looked in to `LIMITS.depth` levels: a folder that is a game is
 * one, and nothing under it is looked at. The last level is asked in one question of the level
 * over it (the door's `below`), so the deepest folders are never listed. The newest first.
 */
export async function walk(roots: readonly string[], io: ScanIo, limits = LIMITS): Promise<Scan> {
  const started = io.now();
  // The shallowest level each folder was reached at: a place that is also inside another is walked as a place.
  const reached = new Map<string, number>();
  const queue: { path: string; depth: number }[] = [];
  for (const path of roots)
    if (!reached.has(path)) {
      reached.set(path, 0);
      queue.push({ path, depth: 0 });
    }
  const games = new Map<string, Omit<FoundGame, "name" | "changedAtMs" | "icon">>();
  let asked = 0;
  let cut = false;
  const offer = (path: string, depth: number) => {
    const was = reached.get(path);
    if (was !== undefined && was <= depth) return;
    reached.set(path, depth);
    queue.push({ path, depth });
  };
  const visit = async ({ path, depth }: { path: string; depth: number }) => {
    if (reached.get(path)! < depth) return;
    if (asked >= limits.folders || io.now() - started > limits.ms) {
      cut = true;
      return;
    }
    asked++;
    const listed = await io.project(path).catch(() => null);
    const first = listed?.files[0];
    if (first) {
      const file = listed.files.find((f) => f.file === listed.open) ?? first;
      games.set(path, { path, file: file.file, space: file.space, scenes: file.scenes });
      return;
    }
    if (depth >= limits.depth) return;
    if (depth === limits.depth - 1) {
      for (const below of listed?.below ?? []) if (!skipped(below.name)) offer(below.path, depth + 1);
      return;
    }
    const entries = await io.list(path).catch(() => [] as Entry[]);
    if (sourceCheckout(entries)) return;
    for (const entry of entries)
      if (entry.kind === "dir" && entry.path && !skipped(entry.name)) offer(entry.path, depth + 1);
  };
  await new Promise<void>((done) => {
    let active = 0;
    const pump = () => {
      while (active < limits.parallel && queue.length) {
        active++;
        void visit(queue.shift()!).finally(() => {
          active--;
          pump();
        });
      }
      if (!active && !queue.length) done();
    };
    pump();
  });
  // What each game says of itself: its title, its icon, and when its project file changed.
  const found = await Promise.all(
    [...games.values()].map(async (game): Promise<FoundGame> => {
      const entries = await io.list(game.path).catch(() => [] as Entry[]);
      const at = entries.find((e) => e.kind === "file" && e.name === game.file);
      const text = at ? await io.read(at.path).catch(() => "") : "";
      const { title, icon } = projectNames(text);
      return {
        ...game,
        name: title ?? lastPart(game.path),
        changedAtMs: at?.mtimeMs ?? null,
        icon: icon && at ? `${at.path}\n${icon}` : null,
      };
    }),
  );
  found.sort((a, b) => (b.changedAtMs ?? 0) - (a.changedAtMs ?? 0) || a.name.localeCompare(b.name));
  return { games: found, cut };
}

/** The places under `home` that are there, as the host writes their paths, and `also` (the games folder). */
export async function placesUnder(home: string, io: Pick<ScanIo, "list">, also: string[] = []): Promise<string[]> {
  const places: string[] = [];
  const cache = new Map<string, Promise<Entry[]>>();
  const list = (path: string) => {
    if (!cache.has(path))
      cache.set(
        path,
        io.list(path).catch(() => []),
      );
    return cache.get(path)!;
  };
  for (const place of PLACES) {
    let at: string | null = home;
    for (const part of place.split("/")) {
      // oxlint-disable-next-line no-await-in-loop -- walks down one path part at a time; each folder is listed from the one above
      const entries: Entry[] = at ? await list(at) : [];
      at = entries.find((e) => e.kind === "dir" && e.name.toLowerCase() === part.toLowerCase())?.path ?? null;
    }
    if (at) places.push(at);
  }
  return [...new Set([...also.filter(Boolean), ...places])];
}

/** The editor's own commands, for the walk. */
const HOST_IO: ScanIo = {
  list: (path) => call(commands.fsReadDir(path)),
  project: (path) => call(commands.engineProjectFiles(path)),
  read: (path) => call(commands.fsReadText(path)),
  now: () => Date.now(),
};

/** Kept on this computer between runs of the app, so the screen shows them at once. */
const KEPT = "coldwave.start.found";

interface Found {
  games: FoundGame[];
  /** When the last walk ended; null before any. */
  at: number | null;
  /** A walk is under way. */
  looking: boolean;
  /** The last walk stopped at a limit before it had looked everywhere. */
  cut: boolean;
  /** The places looked in, as the host writes them. */
  places: string[];
}

function readKept(): Pick<Found, "games" | "at" | "places"> {
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT) ?? "null") as Partial<Found> | null;
    if (kept && Array.isArray(kept.games))
      return {
        games: kept.games.filter((g) => g && typeof g.path === "string" && typeof g.name === "string"),
        at: typeof kept.at === "number" ? kept.at : null,
        places: Array.isArray(kept.places) ? kept.places.filter((p) => typeof p === "string") : [],
      };
  } catch {
    // Nothing kept: the screen waits for the walk.
  }
  return { games: [], at: null, places: [] };
}

export const useFound = create<Found>(() => ({ ...readKept(), looking: false, cut: false }));

let walking: Promise<void> | null = null;
/** Walked once a run of the app; again only when asked. */
let walked = false;

/**
 * Looks for games again (`again`), or once a run of the app: in the places under `home` that
 * are there and in `gamesFolder`. The screen shows what was kept meanwhile.
 */
export function lookForGames(home: string | null, gamesFolder: string, again = false, io = HOST_IO): Promise<void> {
  if (!home || (!isTauri() && io === HOST_IO)) return Promise.resolve();
  if (walking) return walking;
  if (walked && !again) return Promise.resolve();
  walked = true;
  useFound.setState({ looking: true });
  walking = (async () => {
    try {
      const places = await placesUnder(home, io, [gamesFolder]);
      const { games, cut } = await walk(places, io);
      const at = io.now();
      useFound.setState({ games, at, places, cut, looking: false });
      try {
        localStorage.setItem(KEPT, JSON.stringify({ games, at, places }));
      } catch {
        // Not kept: the next run walks before it shows them.
      }
    } finally {
      useFound.setState({ looking: false });
      walking = null;
    }
  })();
  return walking;
}

/** The picture a found game names for itself (`[export] icon`), read by the host as a `data:` address. */
export async function iconOf(icon: string): Promise<string | null> {
  const [file, value] = icon.split("\n");
  if (!file || !value || !isTauri()) return null;
  const path = await call(commands.fsResolveReference(file, value)).catch(() => null);
  return path ? call(commands.fsReadImage(path)).catch(() => null) : null;
}

export function _resetFoundForTests() {
  walking = null;
  walked = false;
  useFound.setState({ games: [], at: null, places: [], looking: false, cut: false });
}
