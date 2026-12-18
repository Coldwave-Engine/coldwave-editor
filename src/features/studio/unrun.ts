/**
 * A game opened with "Only read its files" (home.html, frame w12): the folder is not trusted,
 * so nothing of it runs. The editor is whole all the same, from the game's text: its things
 * are the tables of its scene file, its size the project file's. The transport says that the
 * scripts have not run, and offers the other answer, Open and run, as its one press.
 */
import { create } from "zustand";
import { readFacts } from "@/platform/gameFolder";
import { call, commands } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { isRemoteRoot } from "@/platform/remote";

/** A thing as its scene file writes it: a table, and the parts it gives it. */
export interface TextThing {
  name: string;
  parts: string[];
  /** The file it is written in, as an absolute path, and the line of its table, from zero. */
  file: string;
  line: number;
}

/** What the game's text says of it. */
export interface ReadGame {
  /** The project file's name, and the scene the game starts in, as the project names it. */
  project: string;
  scene: string | null;
  /** The size its frame is drawn at (`[window] size`; left out, the engine's 960 by 540). */
  width: number;
  height: number;
  /** How many scenes the project file names, and how many scripts the folder holds. */
  scenes: number;
  /** The scene files the project file names, the one the game starts in first. */
  named: string[];
  scripts: number;
  things: TextThing[];
  /** The engine's revision the game was last tested on (`replay`'s `engine`, "0.0.1 r481": 481); null with none. */
  madeFor: number | null;
}

/** The scene files a project file names: the one the game starts in, then its `scenes` list. */
export function scenesNamed(gameToml: string): string[] {
  const first = /^\s*scene\s*=\s*(?:"([^"]*)"|'([^']*)')/m.exec(gameToml);
  const list = /^\s*scenes\s*=\s*\[([^\]]*)\]/m.exec(gameToml)?.[1] ?? "";
  const named = [
    first ? (first[1] ?? first[2] ?? "") : "",
    ...[...list.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2] ?? ""),
  ];
  return [...new Set(named.filter(Boolean))];
}

/** The revision a project file's `replay` stamp names (`replay = { …, engine = "0.0.1 r481" }`, or a `[replay]` table): 481. */
export function madeForOf(gameToml: string): number | null {
  const inline = /^\s*replay\s*=\s*\{([^\n]*)\}/m.exec(gameToml)?.[1];
  const table = /^\s*\[replay\]\s*$([\s\S]*?)(?=^\s*\[|(?![\s\S]))/m.exec(gameToml)?.[1];
  const engine = /\bengine\s*=\s*"[^"]*\br(\d+)\b/.exec(inline ?? table ?? "")?.[1];
  return engine ? Number(engine) : null;
}

/** The engine's frame when a project file names none (`frost reference`, [window]). */
const WINDOW_SIZE = [960, 540] as const;

/** The size a game's frame is drawn at, as the project file's `[window] size` says it. */
export function windowSizeOf(gameToml: string): { width: number; height: number } {
  const table = /^\s*\[window\]\s*$([\s\S]*?)(?=^\s*\[|(?![\s\S]))/m.exec(gameToml)?.[1] ?? "";
  const size = /^\s*size\s*=\s*\[\s*(\d+)\s*,\s*(\d+)\s*\]/m.exec(table);
  const [width, height] = size ? [Number(size[1]), Number(size[2])] : WINDOW_SIZE;
  return { width, height };
}

/** The scene files a scene starts with (`include = ["common.toml"]`), as it names them. */
export function includesOf(sceneToml: string): string[] {
  const list = /^\s*include\s*=\s*\[([^\]]*)\]/m.exec(sceneToml)?.[1] ?? "";
  return [...list.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2] ?? "");
}

/**
 * The things a scene file writes: each top-level table is one, and what it holds are its
 * parts (`Sprite = { … }` in the table, or a table of its own, `[room.Tilemap]`). Text
 * between triple quotes (a tilemap's rows) is not read.
 */
export function thingsIn(sceneToml: string, file: string): TextThing[] {
  const things: TextThing[] = [];
  let now: TextThing | null = null;
  let quoted = false;
  sceneToml.split("\n").forEach((text, line) => {
    const fences = text.split('"""').length - 1;
    const was = quoted;
    if (fences % 2 === 1) quoted = !quoted;
    if (was) return;
    const table = /^\s*\[([A-Za-z0-9_-]+)(?:\.([A-Za-z0-9_-]+))?\]\s*(?:#.*)?$/.exec(text);
    if (table) {
      const [, name, part] = table;
      now = things.find((thing) => thing.name === name) ?? null;
      if (!now) things.push((now = { name: name!, parts: [], file, line }));
      if (part && !now.parts.includes(part)) now.parts.push(part);
      return;
    }
    const part = /^\s*([A-Z][A-Za-z0-9_]*)\s*=/.exec(text)?.[1];
    if (part && now && !now.parts.includes(part)) now.parts.push(part);
  });
  return things;
}

export const useReadGame = create<{ root: string | null; game: ReadGame | null }>(() => ({ root: null, game: null }));

const folderOf = (file: string) => file.replace(/[\\/][^\\/]*$/, "");
const text = (path: string) => call(commands.fsReadText(path)).catch(() => null);

/** Reads the game in `root` from its files: the project file, its scene and what that includes. */
export async function readGame(root: string): Promise<void> {
  if (useReadGame.getState().root !== root) useReadGame.setState({ root, game: null });
  const facts = await readFacts(root);
  if (!facts) return;
  const project = `${root}/${facts.project}`;
  const toml = (await text(project)) ?? "";
  const scene = /^\s*scene\s*=\s*(?:"([^"]*)"|'([^']*)')/m.exec(toml);
  const sceneName = scene ? (scene[1] ?? scene[2] ?? null) : null;
  const things: TextThing[] = [];
  if (sceneName) {
    const file = `${root}/${sceneName}`;
    const own = (await text(file)) ?? "";
    // A scene starts with the things of the scenes it includes; an included scene includes nothing.
    for (const name of includesOf(own)) {
      const included = `${folderOf(file)}/${name}`;
      // oxlint-disable-next-line no-await-in-loop -- the included scenes are read in the order the scene names them
      things.push(...thingsIn((await text(included)) ?? "", included));
    }
    for (const thing of thingsIn(own, file)) if (!things.some((t) => t.name === thing.name)) things.push(thing);
  }
  if (useReadGame.getState().root !== root) return;
  useReadGame.setState({
    game: {
      project: facts.project,
      scene: sceneName,
      ...windowSizeOf(toml),
      scenes: facts.scenes,
      named: scenesNamed(toml),
      scripts: facts.scripts.length,
      things,
      madeFor: madeForOf(toml),
    },
  });
}

/**
 * The other answer, given here: the folder may run, and is not asked again. The window's
 * project is read again, trusted, and the game starts.
 */
export async function openAndRun(): Promise<boolean> {
  const project = useProject.getState().project;
  if (!project || project.trusted !== false) return false;
  await call(commands.projectTrustSet(project.root, true, false));
  if (isRemoteRoot(project.root)) await call(commands.remoteTrustSet(true));
  const now = await commands.projectCurrent().catch(() => null);
  if (now) useProject.setState({ project: now, settings: now.settings });
  else useProject.setState({ project: { ...project, trusted: true } });
  return true;
}
