/**
 * What Undo would take back, in words: "Undo: kept ball.luau", "Undo: put back 2 files",
 * "Undo: rename a.luau to b.luau". One wording for the rail's mark (which asks for a second
 * press) and the foot of the drawer of changes. A step nobody named is said by its file. And
 * what Redo would make again, for the rail's mark when the step is a decision.
 */
import type { useTx } from "@/platform/i18n";

type Tx = ReturnType<typeof useTx>;

/** One file by its name, several by their number. */
export const filesWord = (files: readonly string[], tx: Tx): string =>
  files.length === 1 ? files[0]! : tx`${files.length} files`;

export function undoWords(step: { kind: string; files: readonly string[]; what?: string | null }, tx: Tx): string {
  const file = filesWord(step.files, tx);
  const [first = "", second = ""] = step.files;
  if (step.kind === "kept") return tx`Undo: kept ${file}`;
  if (step.kind === "putBack") return tx`Undo: put back ${file}`;
  if (step.kind === "renamed" && second) return tx`Undo: rename ${first} to ${second}`;
  if (step.kind.startsWith("file:") && first) return tx`Undo: add ${first} to the game`;
  if (step.kind === "files" && step.what === "removed" && first) return tx`Undo: remove ${first}`;
  if (step.kind === "files" && step.what === "accepted" && first) return tx`Undo: accept ${first}`;
  if (step.kind === "files" && step.what === "clip" && first) return tx`Undo: change a clip in ${first}`;
  if (step.kind === "files" && step.what === "tuning" && first) return tx`Undo: write the tuning to ${first}`;
  if (step.kind === "files" && step.what === "brought" && first) return tx`Undo: bring in ${file}`;
  return step.files.length > 0 ? tx`Undo: the last step in ${file}` : tx("Undo: the last step");
}

/** What Redo would make again: "Redo: kept ball.luau", "Redo: put back 2 files". */
export function redoWords(step: { kind: string; files: readonly string[] }, tx: Tx): string {
  const file = filesWord(step.files, tx);
  if (step.kind === "kept") return tx`Redo: kept ${file}`;
  if (step.kind === "putBack") return tx`Redo: put back ${file}`;
  return tx("Redo: the last undone step");
}

/**
 * What the rail says of a step of files that was undone (`fileBack`) or redone (`fileAgain`):
 * the step named by what it had done. `did`: `added` (a scene or script added to the game;
 * also a step from before steps said what they did), `removed`, `renamed` (`files`: the name
 * before, the name after), `accepted`, `clip` (a clip changed in the project file), `tuning`
 * (the tuning written to it), `brought` (files brought into the game), or `written` for files
 * written for nobody said what.
 */
export function fileStepWords(
  d: { kind: "fileBack" | "fileAgain"; files: readonly string[]; did?: string },
  tx: Tx,
): string {
  const [file = "", to = ""] = d.files;
  const undone = d.kind === "fileBack";
  const count = d.files.length;
  switch (d.did) {
    case "removed":
      return undone ? tx`Undone: Remove ${file}` : tx`Redone: Remove ${file}`;
    case "renamed":
      return undone ? tx`Undone: Rename ${file} to ${to}` : tx`Redone: Rename ${file} to ${to}`;
    case "accepted":
      return undone ? tx`Undone: Accept ${file}` : tx`Redone: Accept ${file}`;
    case "clip":
      return undone ? tx`Undone: Change a clip in ${file}` : tx`Redone: Change a clip in ${file}`;
    case "tuning":
      return undone ? tx`Undone: Write the tuning to ${file}` : tx`Redone: Write the tuning to ${file}`;
    case "brought":
      if (count === 1) return undone ? tx`Undone: Bring in ${file}` : tx`Redone: Bring in ${file}`;
      return undone ? tx`Undone: Bring in ${count} files` : tx`Redone: Bring in ${count} files`;
    case "written":
      if (count === 1) return undone ? tx`Undone: ${file} is as it was before` : tx`Redone: ${file} is written again`;
      return undone ? tx`Undone: ${count} files are as they were before` : tx`Redone: ${count} files are written again`;
    default:
      return undone ? tx`Undone: Add ${file} to the game` : tx`Redone: Add ${file} to the game`;
  }
}
