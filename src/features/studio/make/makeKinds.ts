/**
 * What a game needs, as Make lists it (Gen frame 7, the kinds column): sheets, pictures, tile
 * sets, textures, skies, models, rigs and clips, sounds, music, voices, poses and styles, fonts.
 * Each is one of the game's kinds of file (a texture or a sky is a picture, music and a voice are
 * sounds, a rig is a model), told apart by the folder it is kept in; poses and styles are not
 * files this engine reads yet. Each has the word a connection makes it by and its folder.
 */
import type { FileKind } from "../gameFiles";
import type { IconName } from "@/ui/kit/Icon";

export type MakeKind =
  | "sheet"
  | "picture"
  | "tileset"
  | "texture"
  | "sky"
  | "model"
  | "rig"
  | "sound"
  | "music"
  | "voice"
  | "pose"
  | "font";

export interface MakeKindRow {
  kind: MakeKind;
  plural: string;
  /** The word a connection says it makes them by. */
  makes: string;
  /** The kind of file it is to the game; null: no file this engine reads (poses and styles). */
  file: FileKind | null;
  /** The folder a new one is kept in, from the game's folder. */
  folder: string;
  icon: IconName;
}

export const MAKE_KIND_ROWS: readonly MakeKindRow[] = [
  { kind: "sheet", plural: "Sheets", makes: "sheets", file: "sheet", folder: "art", icon: "image" },
  { kind: "picture", plural: "Pictures", makes: "pictures", file: "picture", folder: "art", icon: "image" },
  { kind: "tileset", plural: "Tile sets", makes: "tilesets", file: "tileset", folder: "art", icon: "tiles" },
  { kind: "texture", plural: "Textures", makes: "textures", file: "picture", folder: "textures", icon: "layers" },
  { kind: "sky", plural: "Skies", makes: "skies", file: "picture", folder: "skies", icon: "light" },
  { kind: "model", plural: "Models", makes: "models", file: "model", folder: "models", icon: "thing" },
  { kind: "rig", plural: "Rigs, clips", makes: "rigs", file: "model", folder: "rigs", icon: "bars" },
  { kind: "sound", plural: "Sounds", makes: "sounds", file: "sound", folder: "sounds", icon: "sound" },
  { kind: "music", plural: "Music", makes: "music", file: "sound", folder: "music", icon: "wave" },
  { kind: "voice", plural: "Voices", makes: "voices", file: "sound", folder: "voices", icon: "people" },
  { kind: "pose", plural: "Poses and styles", makes: "poses", file: null, folder: "poses", icon: "body" },
  { kind: "font", plural: "Fonts", makes: "fonts", file: "font", folder: "fonts", icon: "text" },
];

export const kindRow = (kind: MakeKind): MakeKindRow => MAKE_KIND_ROWS.find((r) => r.kind === kind)!;

/** The kind of file a Make kind is to the game. */
export const fileKindOf = (kind: MakeKind): FileKind | null => kindRow(kind).file;

/** A Make kind for a kind of file the game has (a replay's step), when Make lists it. */
export function asMakeKind(kind: FileKind | null | undefined): MakeKind | null {
  return MAKE_KIND_ROWS.find((r) => r.kind === kind)?.kind ?? null;
}

/** Folders a kind is also kept in, beside its own: music/, voice/ and voices/, sky/ and skies/. */
const ALSO: Partial<Record<MakeKind, string[]>> = {
  sky: ["sky"],
  voice: ["voice"],
  rig: ["anims", "animations"],
};

/**
 * Which Make kind a file of the game is: its kind of file, told apart by its folder (a picture
 * kept in textures/ is a texture, one in skies/ a sky; a sound in music/ is music; a model in
 * rigs/ a rig). Null: Make does not list it (a scene, a script).
 */
export function makeKindOf(path: string, kind: FileKind | null | undefined): MakeKind | null {
  if (!kind) return null;
  const top = path.includes("/") ? path.slice(0, path.indexOf("/")).toLowerCase() : "";
  const kept = MAKE_KIND_ROWS.find(
    (r) => r.file === kind && r.kind !== kind && (r.folder === top || (ALSO[r.kind] ?? []).includes(top)),
  );
  return kept?.kind ?? asMakeKind(kind);
}

/** How many files of each Make kind the game has. */
export function countKinds(
  files: readonly { path: string }[],
  kinds: Readonly<Record<string, FileKind | null | undefined>>,
): Partial<Record<MakeKind, number>> {
  const counts: Partial<Record<MakeKind, number>> = {};
  for (const { path } of files) {
    const kind = makeKindOf(path, kinds[path]);
    if (kind) counts[kind] = (counts[kind] ?? 0) + 1;
  }
  return counts;
}
