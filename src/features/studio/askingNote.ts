/**
 * Undo or Redo is about to take back, or make again, a decision about a change (a Keep, a Not
 * this one): the first press says so where a person looks, in the dock's passing line, with the
 * key that does it; the second press does it, and the line no longer says it.
 */
import { tx } from "@/platform/i18n";
import { shortcutLabel } from "@/platform/keymap";
import { passingNote, unsayPassing } from "./passingNote";
import type { TrialState } from "./trial";
import { redoWords, undoWords } from "./undoWords";

type Asking = NonNullable<TrialState["asking"]>;

let said: string | null = null;

/** Says the question of `asking` in the dock's line, or (null) stops saying the last one. */
export function sayAsking(asking: Asking | null): void {
  if (said) unsayPassing(said);
  said = null;
  if (!asking) return;
  const redo = asking.direction === "redo";
  const undo = redo ? redoWords(asking, tx) : undoWords(asking, tx);
  const key = shortcutLabel(redo ? "studio.step.redo" : "studio.step.undo");
  said = passingNote({
    title: key ? tx`${undo} · press ${key} again` : tx`${undo} · press again`,
    body: asking.files.join("\n"),
  });
}
