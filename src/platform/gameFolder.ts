/**
 * A game's folder, read without running anything: what the file system and the engine door's
 * list of project files say of it. The trust question and a game opened only to read show it.
 */
import { call, commands, type FileEntry } from "./ipc";

/** What the file system says of the folder asked about. */
export interface FolderFacts {
  path: string;
  name: string;
  /** Its scripts, by file name, whatever their language: what its project file names (`scripts`, then `libraries`), the first one first. */
  scripts: string[];
  /** Its project file (the one the game opens with), and how many scenes that names. */
  project: string;
  scenes: number;
  /** How many pictures its folders hold. */
  pictures: number;
}

/** The kinds of file a game's pictures are. */
const PICTURES = /\.(png|jpe?g|gif|webp|aseprite)$/i;

/** How deep the question looks for pictures: the game's folder and the folders in it. */
const DEPTH = 2;

/**
 * The game in `path`, read without running anything: its project file and how many scenes it
 * names, as the engine door lists a folder's project files (`engine_project_files`, the one
 * answer to "is this a game"), then its scripts and pictures; null when the folder holds no
 * project file and is not a game.
 */
export async function readFacts(path: string): Promise<FolderFacts | null> {
  const listed = await call(commands.engineProjectFiles(path)).catch(() => null);
  const opens = listed?.files.find((file) => file.file === listed.open) ?? listed?.files[0];
  if (!opens) return null;
  const project = opens.file;
  const toml = (await call(commands.fsReadText(`${path}/${project}`)).catch(() => null)) ?? "";
  let pictures = 0;
  const walk = async (dir: string, depth: number) => {
    const entries: FileEntry[] = await call(commands.fsReadDir(dir)).catch(() => []);
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      // oxlint-disable-next-line no-await-in-loop -- the walk reads one folder at a time, which keeps its load on the host bounded
      if (entry.kind === "dir" && depth < DEPTH) await walk(`${dir}/${entry.name}`, depth + 1);
      else if (entry.kind === "file" && PICTURES.test(entry.name)) pictures++;
    }
  };
  await walk(path, 1);
  const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  return { path, name, project, scripts: scriptsNamed(toml), scenes: opens.scenes, pictures };
}

/**
 * The scripts a project file names, by file name: its `scripts` (or `script`), then its
 * `libraries`, in Luau or C#. They are what the engine loads and runs, and the only code it
 * runs: a script cannot load another file. The script the game starts from stands first, the
 * others by name.
 */
export function scriptsNamed(toml: string): string[] {
  const listed = (key: string) => {
    const value = new RegExp(`^\\s*${key}\\s*=\\s*(\\[[^\\]]*\\]|"[^"]*"|'[^']*')`, "m").exec(toml)?.[1] ?? "";
    // Each string of the value, a comment's words left out.
    const strings = value.replace(/#[^\n]*/g, "").matchAll(/"([^"]*)"|'([^']*)'/g);
    return [...strings].map((m) => (m[1] ?? m[2] ?? "").split("/").pop() ?? "").filter(Boolean);
  };
  const [first, ...rest] = [...listed("scripts?"), ...listed("libraries")];
  return first === undefined ? [] : [first, ...rest.sort((a, b) => a.localeCompare(b))];
}
