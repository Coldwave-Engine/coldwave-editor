/**
 * Find anything's state: open or not, the query, which answer is in front; and what it reads
 * when it opens, so typing never waits: each thing's parts from the running game (to find a
 * thing by a value it holds, and to show it in front), and each picture's size and sound's
 * length from the game's files (an asset says "art · 12 × 17", "sounds · 0.2 s").
 */
import { create } from "zustand";
import { getContext, type ContextKeys } from "@/platform/context";
import { call, commands, type EngineComponentValues } from "@/platform/ipc";
import { fieldText, projectFolder } from "./model";
import { gamesOwn, plainName } from "./groups";
import { lengthText } from "./gameFiles";
import { loadLibrary, useLibrary } from "./library";
import { sheet } from "./sheets";
import { useStudio } from "./store";

interface FindState {
  open: boolean;
  query: string;
  /** The answer in front, counted over all kinds. */
  at: number;
  /** Each thing's parts, by its id, as the game had them when Find opened. */
  parts: Record<string, EngineComponentValues[]>;
  /** What each picture or sound measures ("12 × 17", "0.2 s"), by its path in the game's folder. */
  measures: Record<string, string>;
  /** The place Find was opened from, as it was then: what is offered there, and its keys. */
  from: ContextKeys;
}

export const useFind = create<FindState>(() => ({
  open: false,
  query: "",
  at: 0,
  parts: {},
  measures: {},
  from: {},
}));

/** At most this many things have their parts read when Find opens. */
const READ_AT_MOST = 300;
/** At most this many files are measured when Find opens. */
const MEASURE_AT_MOST = 80;

/** A thing's own values ("Field value"), from the parts the game itself declares. */
export function ownValues(parts: readonly EngineComponentValues[] | undefined): string[] {
  const { components } = useStudio.getState();
  const declared = components.some((c) => c.declared)
    ? new Set(components.filter((c) => c.declared).map((c) => c.name))
    : null;
  return (parts ?? [])
    .filter((c) => gamesOwn(c.component, declared))
    .flatMap((c) => c.fields.map((f) => `${plainName(f.name)} ${fieldText(f.value)}`));
}

export async function openFind(): Promise<void> {
  if (useFind.getState().open) return;
  useFind.setState({ open: true, at: 0, from: { ...getContext() } });
  void loadLibrary().then(measure);
  const { entities } = useStudio.getState();
  const read = await Promise.all(
    entities.slice(0, READ_AT_MOST).map(async (e) => {
      const parts = await call(commands.engineEntity(e.id)).catch(() => null);
      return [e.id, parts ?? []] as const;
    }),
  );
  if (useFind.getState().open) useFind.setState({ parts: Object.fromEntries(read) });
}

/** Reads the pictures' sizes and the sounds' lengths the asset rows say. */
async function measure(): Promise<void> {
  const project = useStudio.getState().project;
  const { files, kinds } = useLibrary.getState();
  if (!project || !files) return;
  const root = projectFolder(project);
  const known = useFind.getState().measures;
  const wanted = files
    .filter((f) => !known[f.path] && ["sheet", "picture", "tileset", "sound"].includes(kinds[f.path] ?? ""))
    .slice(0, MEASURE_AT_MOST);
  const got = await Promise.all(
    wanted.map(async (f): Promise<[string, string] | null> => {
      if (kinds[f.path] === "sound") {
        const length = await soundLength(f.path);
        return length === null ? null : [f.path, lengthText(length)];
      }
      const image = await sheet(`${root}/${f.path}`);
      return image ? [f.path, `${image.naturalWidth} × ${image.naturalHeight}`] : null;
    }),
  );
  const measures = Object.fromEntries(got.filter((g): g is [string, string] => g !== null));
  useFind.setState((s) => ({ measures: { ...s.measures, ...measures } }));
}

/** A sound's length in seconds, as the engine hands it over; null when it cannot be read. */
async function soundLength(path: string): Promise<number | null> {
  try {
    const url = await call(commands.engineSound(path));
    const bytes = await (await fetch(url)).arrayBuffer();
    const Context =
      window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    return (await new Context().decodeAudioData(bytes)).duration;
  } catch {
    return null;
  }
}

export function closeFind() {
  useFind.setState({ open: false });
}

export function toggleFind(): Promise<void> | void {
  return useFind.getState().open ? closeFind() : openFind();
}
