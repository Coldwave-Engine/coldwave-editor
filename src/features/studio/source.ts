/**
 * Where a thing of the game is written: a named thing is a table of the scene file
 * (`[paddle_0]`), or of a scene that one starts from (`include`). Things a script makes while
 * the game runs have no place to point at.
 */
import { useEffect, useState } from "react";
import { call, commands } from "@/platform/ipc";
import { projectPath } from "./model";
import { useStudio } from "./store";
import { thingById } from "./thingIndex";

export interface Source {
  /** Absolute path of the file. */
  file: string;
  /** Its name as the project writes it. */
  name: string;
  /** Line of the thing's table, from zero. */
  line: number;
}

/** The line (from zero) of the table `[name]` in a scene file; null when it has none. */
export function lineInScene(scene: string, name: string): number | null {
  const head = `[${name}]`;
  const at = scene.split("\n").findIndex((line) => line.trim() === head);
  return at < 0 ? null : at;
}

/**
 * The scenes a scene file starts from: `include = ["common.toml"]` among its first lines,
 * before any table (paths from the game's folder). A scene that includes has those scenes'
 * things too, written there and not in it.
 */
export function includesOf(scene: string): string[] {
  for (const line of scene.split("\n")) {
    const text = line.trim();
    if (text.startsWith("[")) return [];
    const list = /^include\s*=\s*\[(.*)\]/.exec(text)?.[1];
    if (list !== undefined) return [...list.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2]!);
  }
  return [];
}

/**
 * Where a named thing's table is: in the scene, or in a scene it starts from (an included
 * scene includes nothing itself). `read` gives a file of the game's folder by its name, null
 * when it cannot be read. The engine says the same file and line for a thing (`world.entities`).
 */
export async function placeIn(
  scene: string,
  name: string,
  read: (file: string) => Promise<string | null>,
): Promise<{ name: string; line: number } | null> {
  const text = await read(scene);
  if (text === null) return null;
  const own = lineInScene(text, name);
  if (own !== null) return { name: scene, line: own };
  for (const included of includesOf(text)) {
    // oxlint-disable-next-line no-await-in-loop -- included scenes are searched in order and the first that holds the thing wins
    const shared = await read(included);
    const line = shared === null ? null : lineInScene(shared, name);
    if (line !== null) return { name: included, line };
  }
  return null;
}

/** The place of the picked thing, read from the scene (and what it starts from) as it is on disk now. */
export async function sourceOfPicked(): Promise<Source | null> {
  const { project, scene, entities, selection } = useStudio.getState();
  const name = entities.find((e) => e.id === selection)?.name;
  if (!project || !name || !scene) return null;
  const read = async (file: string) => {
    const path = projectPath(project, file);
    return path === null ? null : call(commands.fsReadText(path)).catch(() => null);
  };
  const place = await placeIn(scene, name, read);
  const file = place && projectPath(project, place.name);
  return place && file ? { file, ...place } : null;
}

/**
 * The same for a component: read again when another thing is picked, a file loads, or the
 * game is in another scene (a thing picked again there by its name is written in that file).
 */
export function useSource(): Source | null {
  const selection = useStudio((s) => s.selection);
  const named = useStudio((s) => Boolean(thingById(s.entities, s.selection)?.name));
  const version = useStudio((s) => s.reloads.length);
  const scene = useStudio((s) => s.scene);
  const key = `${selection}:${version}:${scene}`;
  const [found, setFound] = useState<{ key: string; source: Source | null } | null>(null);
  useEffect(() => {
    if (!named) return;
    let current = true;
    void sourceOfPicked().then((source) => current && setFound({ key, source }));
    return () => {
      current = false;
    };
  }, [named, key]);
  return named && found?.key === key ? found.source : null;
}
