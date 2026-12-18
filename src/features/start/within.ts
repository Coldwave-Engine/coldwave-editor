/**
 * The games inside a folder that is not one itself (a repository whose game is
 * `harbor/harbor.toml`): its folders walked three levels down, past what is never a game's
 * (hidden folders, a tool's or a download's), each asked of the engine door whether it is a
 * game (`engine_project_files`: the one rule for that), and each project file it holds read for
 * what ranks it: the one the folder's README, ENGINE or a script at its top names, or the one
 * that records a run, first; a bench, a sweep, a try or a lab file last. Nothing here joins a
 * path: every path is the host's.
 */
import { call, commands } from "@/platform/ipc";

/** How far below the chosen folder a game is looked for. */
export const DEPTH = 3;

/** Folders never a game's, in any case of letters; hidden ones (`.git`, `.cache`) are skipped too. */
const NOT_GAMES = ["node_modules", "target", "build", "downloads", "bin"];

/** One project file found inside the folder. */
export interface GameWithin {
  /** The folder that holds it, as the host writes it. */
  folder: string;
  /** That folder from the one chosen: `harbor`, `games/arena`; empty for the chosen one itself. */
  under: string;
  /** `harbor.toml`. */
  file: string;
  space: string;
  scenes: number;
  /** It records a run (`replay`). */
  records: boolean;
  /** Its scripts are C# (`.cs`). */
  csharp: boolean;
  /** The folder's README, ENGINE or a script at its top names it. */
  named: boolean;
}

/** A bench, a sweep, a try or a lab: a project file of the game's, not the game. */
export function aside(file: string): boolean {
  return /^(bench|sweep|try)|lab\.toml$/i.test(file);
}

/** A folder of a game's tests, benches, labs or tries: what it holds is the game's, not a game. */
export function asideFolder(under: string): boolean {
  return under.split("/").some((part) => /^(tests?|bench(es)?|labs?|sweeps?|tries|try|fixtures?|repro)$/i.test(part));
}

/** Whether a game inside is one to offer folded away: an aside file, or in an aside folder. */
export function folded(game: Pick<GameWithin, "file" | "under">): boolean {
  return aside(game.file) || asideFolder(game.under);
}

/** The games grouped by the folder they are in, in the order the first of each is ranked. */
export function byFolder(games: readonly GameWithin[]): { under: string; games: GameWithin[] }[] {
  const groups: { under: string; games: GameWithin[] }[] = [];
  for (const game of games) {
    const group = groups.find((g) => g.under === game.under);
    if (group) group.games.push(game);
    else groups.push({ under: game.under, games: [game] });
  }
  return groups;
}

/** The order games are offered in: named, then recording a run, then the rest; asides last; then by place. */
export function ranked(games: readonly GameWithin[]): GameWithin[] {
  const score = (g: GameWithin) => (folded(g) ? -10 : 0) + (g.named ? 4 : 0) + (g.records ? 2 : 0);
  return [...games].sort(
    (a, b) =>
      score(b) - score(a) ||
      a.under.localeCompare(b.under) ||
      Number(b.file === "game.toml") - Number(a.file === "game.toml") ||
      a.file.localeCompare(b.file),
  );
}

/** What a project file's text says of it: whether it records a run, and whether its scripts are C#. */
export function projectSays(text: string): { records: boolean; csharp: boolean } {
  const scripts = /^\s*scripts\s*=\s*\[([^\]]*)\]/m.exec(text)?.[1] ?? "";
  return { records: /^\s*replay\s*=/m.test(text), csharp: /\.cs"/.test(scripts) };
}

/** Whether a top-level text (README, ENGINE, a shell script) names `file` as a word. */
export function names(texts: readonly string[], file: string): boolean {
  const word = new RegExp(`(^|[^\\w.-])${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w-])`);
  return texts.some((text) => word.test(text));
}

const skipped = (name: string) => name.startsWith(".") || NOT_GAMES.includes(name.toLowerCase());

/** The games inside `root`, ranked; none when it holds none within DEPTH levels. */
export async function gamesWithin(root: string): Promise<GameWithin[]> {
  const found: Omit<GameWithin, "named">[] = [];
  let level: { path: string; under: string }[] = [{ path: root, under: "" }];
  for (let depth = 0; depth <= DEPTH && level.length; depth++) {
    const next: { path: string; under: string }[] = [];
    for (const { path, under } of level) {
      // oxlint-disable-next-line no-await-in-loop -- the walk reads one folder at a time, which keeps its load on the host bounded
      const listed = await call(commands.engineProjectFiles(path)).catch(() => null);
      // oxlint-disable-next-line no-await-in-loop -- the walk reads one folder at a time, which keeps its load on the host bounded
      const entries = await call(commands.fsReadDir(path)).catch(() => []);
      if (listed && listed.files.length) {
        // A game's folder: its project files are the game's; nothing below it is looked at.
        for (const f of listed.files) {
          const at = entries.find((e) => e.kind === "file" && e.name === f.file)?.path;
          // oxlint-disable-next-line no-await-in-loop -- one file read at a time, in order; the loop stops or skips by what each read finds
          const text = at ? await call(commands.fsReadText(at)).catch(() => "") : "";
          found.push({ folder: path, under, file: f.file, space: f.space, scenes: f.scenes, ...projectSays(text) });
        }
        continue;
      }
      if (depth === DEPTH) continue;
      for (const entry of entries)
        if (entry.kind === "dir" && !skipped(entry.name))
          next.push({ path: entry.path, under: under ? `${under}/${entry.name}` : entry.name });
    }
    level = next;
  }
  // What the chosen folder's own words name: its READMEs, ENGINE and the scripts at its top.
  const top = await call(commands.fsReadDir(root)).catch(() => []);
  const texts = await Promise.all(
    top
      .filter((e) => e.kind === "file" && /^(readme.*|engine|.*\.sh)$/i.test(e.name))
      .map((e) => call(commands.fsReadText(e.path)).catch(() => "")),
  );
  return ranked(found.map((g) => ({ ...g, named: names(texts, g.file) })));
}

/** The choice made for a folder, kept on this machine: the game's folder and file. */
const KEY = "coldwave.start.within:";

export function chosenWithin(root: string): { folder: string; file: string } | null {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY + root) ?? "null") as { folder?: unknown; file?: unknown } | null;
    return kept && typeof kept.folder === "string" && typeof kept.file === "string"
      ? { folder: kept.folder, file: kept.file }
      : null;
  } catch {
    return null;
  }
}

export function keepWithin(root: string, game: { folder: string; file: string }): void {
  try {
    localStorage.setItem(KEY + root, JSON.stringify({ folder: game.folder, file: game.file }));
  } catch {
    // A choice not kept is asked again next time.
  }
}
