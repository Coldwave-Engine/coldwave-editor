/**
 * How many times a file of the open game was seen changed on disk: a script, its scene or its
 * project file, saved here or by anyone else (reload.ts counts them, from the editor's save and
 * the file watcher). What was read from the game's files before a change is older than the game:
 * a test of two changes plays the files (`change.test`), so its answer is held to this number.
 */
import { create } from "zustand";

export const useGameSaves = create<{ changes: number }>(() => ({ changes: 0 }));

/** A file of the game has another text than the one known, or is gone. */
export function noteGameSave(): void {
  useGameSaves.setState((s) => ({ changes: s.changes + 1 }));
}
