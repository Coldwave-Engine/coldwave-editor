/** A replay snapshots saved steps; only a kept new try can become a later step's input. */
import type { FileKind } from "../gameFiles";
import type { FileFrom } from "../notes";
import { chainOf, type ChainStep } from "./chain";

export type ReplayScope = "this" | "from" | "all";
export interface ReplayRun {
  steps: ChainStep[];
  kinds: Record<string, FileKind | null>;
  outputs: Record<string, string>;
}

export function replayPlan(notes: Readonly<Record<string, FileFrom>>, path: string, scope: ReplayScope): ChainStep[] {
  const chain = chainOf(notes, path);
  const note = notes[path]?.note;
  if (!chain?.steps.length || typeof note?.step !== "number") return [];
  const standing = chain.steps.find((step) => step.step === note.step)!;
  const picked = {
    path,
    note,
    step: note.step,
    earlier: [standing, ...standing.earlier].filter((file) => file.path !== path),
  };
  const steps =
    scope === "all"
      ? chain.steps
      : scope === "this"
        ? [picked]
        : [picked, ...chain.steps.filter((s) => s.step > note.step!)];
  return structuredClone(steps);
}
