/**
 * The name card for a new scene or script: which is being named, and what a name would
 * make. The card says before anything is written which file a name makes and where it is
 * added, or why the name will not do, from what the engine says the game has.
 */
import { create } from "zustand";
import type { Adding, EngineInfo } from "@/platform/ipc";

export const useNaming = create<{ kind: Adding | null; refused: string | null }>(() => ({
  kind: null,
  refused: null,
}));

/** Opens the name card for a new scene or script. */
export function askName(kind: Adding): void {
  useNaming.setState({ kind, refused: null });
}

export function closeNaming(): void {
  useNaming.setState({ kind: null, refused: null });
}

/** What the door refused, said on the card, which stays open. */
export function refuseName(message: string): void {
  useNaming.setState({ refused: message });
}

/** What a name would make: its file, or why it will not do. */
export type NameSaid =
  | { ok: true; file: string; after: string | null }
  | { ok: false; why: "none" | "letters" | "taken"; file: string | null };

const EXTENSION: Record<Adding, string> = { scene: "toml", script: "luau" };

/** The folder of a file the project names ("levels/" of "levels/one.toml"; "" at the top). */
function folderOf(file: string | undefined): string {
  const at = file?.lastIndexOf("/") ?? -1;
  return at < 0 ? "" : file!.slice(0, at + 1);
}

/**
 * What `name` would make in a game the engine describes as `info`, whose scene being worked
 * in is `scene`: the same rule and the same place the engine's door holds to, so the card
 * never promises a file the door would refuse.
 */
export function nameSaid(kind: Adding, name: string, info: EngineInfo | null, scene: string | null): NameSaid {
  const stem = name.trim().replace(new RegExp(`\\.${EXTENSION[kind]}$`), "");
  if (!stem) return { ok: false, why: "none", file: null };
  const scripts = info?.scripts ?? [];
  const scenes = [...new Set([...(info?.scenes ?? []), ...(scene ? [scene] : [])])];
  const beside = kind === "scene" ? (scenes[0] ?? scene ?? undefined) : scripts[0];
  const file = `${folderOf(beside)}${stem}.${EXTENSION[kind]}`;
  if (!/^[a-z0-9_]{1,64}$/.test(stem)) return { ok: false, why: "letters", file: null };
  if ((kind === "scene" ? scenes : scripts).includes(file)) return { ok: false, why: "taken", file };
  return { ok: true, file, after: kind === "script" ? (scripts.at(-1) ?? null) : null };
}

/** How a new scene or script starts when not as the engine's stub. */
export type OtherStart = { copy: string; of: string } | { empty: true };

/**
 * The other way a new one can start, which the card offers beside the engine's stub only when
 * the engine says its add takes it (`info.starts`, an engine after r414): a scene as a copy of
 * the scene open now (`copy` as the project names it, `of` as a person says it), a script
 * with nothing in it. Null from an engine that makes the stub alone.
 */
export function otherStart(kind: Adding, info: EngineInfo | null, scene: string | null): OtherStart | null {
  if (kind === "script") return info?.starts?.empty ? { empty: true } : null;
  const open = scene ?? info?.scene ?? null;
  if (!info?.starts?.copy || !open) return null;
  return { copy: open, of: (open.split("/").pop() ?? open).replace(/\.toml$/, "") };
}
