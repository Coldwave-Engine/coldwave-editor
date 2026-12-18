/**
 * A chain of kept steps, read from the notes the engine answers (`assets.from`): every
 * file whose note names the same `chain`, by its `step`. How many steps there are is counted
 * here: no note says it. Two files kept for one step (a second try kept at step 4) are a said
 * state: the later kept, by its note's time, is the step, the other is listed under it as kept
 * earlier.
 */
import type { FileFrom, SourceNote } from "../notes";

export interface ChainFile {
  path: string;
  note: SourceNote;
}

export interface ChainStep extends ChainFile {
  step: number;
  /** Files kept for this step before the one that stands, latest first. */
  earlier: ChainFile[];
}

export interface Chain {
  name: string;
  steps: ChainStep[];
}

/** When a note says it was kept, in ms: an ISO time, or `@seconds` as an agent's keep writes it. */
export function keptMs(note: SourceNote): number {
  const kept = note.kept ?? "";
  const at = kept.startsWith("@") ? Number(kept.slice(1)) * 1000 : Date.parse(kept);
  return Number.isFinite(at) ? at : 0;
}

/** The chain the file at `path` is a step of, from the notes read; null when its note names none. */
export function chainOf(notes: Readonly<Record<string, FileFrom>>, path: string): Chain | null {
  const name = notes[path]?.note?.chain;
  if (!name) return null;
  const byStep = new Map<number, ChainFile[]>();
  for (const [at, from] of Object.entries(notes)) {
    const note = from.note;
    if (!note || note.chain !== name || typeof note.step !== "number") continue;
    byStep.set(note.step, [...(byStep.get(note.step) ?? []), { path: at, note }]);
  }
  const steps = [...byStep.entries()]
    .sort(([a], [b]) => a - b)
    .map(([step, files]) => {
      const [standing, ...earlier] = [...files].sort((a, b) => keptMs(b.note) - keptMs(a.note));
      return { step, ...standing!, earlier };
    });
  return { name, steps };
}

/** Saved cost words stay as written; a stub note without them says no cost. */
export function costWords(note: SourceNote): string {
  if (note.cost !== undefined) return note.cost;
  if (note.service === "stub" || note.by === "stub") return "stub · no cost";
  return note.cost ?? "";
}
