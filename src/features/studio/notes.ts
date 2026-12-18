/**
 * Where every asset came from, as the engine says it: every file the game loads with how it was
 * made and its licence (`assets.sources`, with the files that have none: warning W1410), and one
 * file's source note, its hash now and whether it changed since it came (`assets.from`). The
 * engine never writes a note; the editor writes one when a person brings a file in (Bring in,
 * library.ts), and a service's note when a person keeps what it made (later).
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { errorText } from "./model";

/** How a file was made, as the engine says it: by hand, by a service, or brought in. */
export type MadeBy = "hand" | "service" | "brought";

/** One file of `assets.sources`. */
export interface SourceFile {
  path: string;
  by: MadeBy;
  noted: boolean;
  service: string;
  model: string;
  licence: string;
  terms: string;
  changed: boolean;
  problem: string | null;
}

/** A file's source note (`X.from.toml`), the keys the engine reads. */
export interface SourceNote {
  /** G9: the chain it is a step of, which step, and the earlier step's file it was made from. */
  chain?: string;
  step?: number;
  in?: string[];
  by?: string;
  service?: string;
  through?: string;
  model?: string;
  asked?: string;
  like?: string[];
  cell?: [number, number];
  frames?: string[];
  colours?: string[];
  try?: number;
  seed?: number;
  made?: string;
  kept?: string;
  terms?: string;
  licence?: string;
  cost?: string;
  from?: string;
  came?: string;
  changed?: string[];
}

/** `assets.from` for one file. */
export interface FileFrom {
  path: string;
  by: MadeBy;
  note: SourceNote | null;
  note_file: string | null;
  hash: string;
  came: string | null;
  changed: boolean;
  problem: string | null;
}

/** The three origins Sources lists by, and every file. */
export type SourcesShown = "every" | MadeBy | "unlicensed";

export const useSources = create<{
  files: SourceFile[] | null;
  unlicensed: string[];
  /** The notes read so far, by path: noted files are read for what was asked and when. */
  notes: Record<string, FileFrom>;
  shown: SourcesShown;
  error: string | null;
}>(() => ({ files: null, unlicensed: [], notes: {}, shown: "every", error: null }));

/** Asks the engine for every file's source, and the notes of those that have one. */
export async function readSources(): Promise<void> {
  try {
    const said = JSON.parse(await call(commands.engineRead("assets.sources", "{}"))) as {
      files?: SourceFile[];
      unlicensed?: string[];
    };
    const files = said.files ?? [];
    useSources.setState({ files, unlicensed: said.unlicensed ?? [], error: null });
    for (const file of files) if (file.noted) await readFrom(file.path);
  } catch (e) {
    useSources.setState({ files: null, unlicensed: [], error: errorText(e) });
  }
}

/** Asks the engine where one file came from: its note, its hash, whether it changed since. */
export async function readFrom(path: string): Promise<FileFrom | null> {
  try {
    const from = JSON.parse(await call(commands.engineRead("assets.from", JSON.stringify({ path })))) as FileFrom;
    useSources.setState((s) => ({ notes: { ...s.notes, [path]: from } }));
    return from;
  } catch {
    return null;
  }
}

/** The files Sources shows for a choice of origin. */
export function shownSources(files: readonly SourceFile[], unlicensed: readonly string[], shown: SourcesShown) {
  if (shown === "every") return [...files];
  if (shown === "unlicensed") return files.filter((f) => unlicensed.includes(f.path));
  return files.filter((f) => originOf(f) === shown);
}

/** A file's origin as Sources groups it: the editor's own stub makes as a service does. */
export function originOf(file: SourceFile): MadeBy {
  return file.by === "hand" || file.by === "brought" ? file.by : "service";
}

/** How many files there are of each origin. */
export function sourceCounts(files: readonly SourceFile[]): Record<MadeBy | "every", number> {
  const counts = { every: files.length, hand: 0, service: 0, brought: 0 };
  for (const f of files) counts[originOf(f)] += 1;
  return counts;
}

/** Where a file the person brought in had been, as they would say it: the home folder as "~". */
export function broughtFrom(path: string): string {
  const folder = path.replace(/[\\/][^\\/]*$/, "");
  return folder.replace(/^\/(Users|home)\/[^/]+/, "~").replace(/^[A-Za-z]:\\Users\\[^\\]+/, "~") || "~";
}
