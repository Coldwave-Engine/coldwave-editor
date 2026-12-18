/**
 * The door to the engine for the numbers a game is tuned by, the game's interface, the text
 * of a change on trial and the game's files: one small typed function a command of the host,
 * for the screens to call. Each answers what the engine (or, for a change on trial, the kept
 * copy) says and nothing else; a refusal is thrown in the engine's own words, its code first.
 */
import type {
  EngineProjectChange,
  EngineProjectRefs,
  EngineProjectRemoved,
  EngineProjectRenamed,
  EngineStepNoted,
  EngineTrialCount,
  EngineTrialDecided,
  EngineTrialPlace,
  EngineTrialText,
  EngineTuning,
  EngineTuningSet,
  EngineTuningWritten,
  EngineUiFocus,
} from "@/platform/ipc";
import { call, commands } from "@/platform/ipc";
import { errorText } from "./model";

/**
 * Every number the game is tuned by: `value` is what a script reads now, `file` what the
 * project file writes now (on `line`, from 1), `default` what the game was loaded with, and
 * `setAt` the step it was last set at while running, as the engine's history says (0 once
 * the game was loaded again with the value in place); null: it is as the file loaded it.
 */
export function readTuning(): Promise<EngineTuning[]> {
  return call(commands.engineTuning());
}

/** Sets one number in the running game. No file is written; `writeTuning` does that. */
export function setTuning(name: string, value: number): Promise<EngineTuningSet> {
  return call(commands.engineTuningSet(name, value));
}

/**
 * "Write it": the running game's numbers into the project file's `[tuning]` table, all that
 * differ from the file or only `names`. One step of the undo stack (kind `files`: undo puts
 * the file back byte for byte); `step` is 0 when the file already writes them all.
 */
export function writeTuning(names?: readonly string[]): Promise<EngineTuningWritten> {
  return call(commands.engineTuningWrite(names ? [...names] : null));
}

/** One node of the game's interface, as `ui.tree` answers it. */
export interface UiNode {
  /** The node's id (`e9.0`), and its scene name when it has one. */
  entity: string;
  name: string | null;
  /** The id of the node it is in; null: the frame. */
  parent: string | null;
  /** What it is: `box`, `button`, `slider`, `choice`, `toggle`, `bar`… in the engine's words. */
  kind: string;
  /** Its box as laid out: the middle, and the size. */
  x: number;
  y: number;
  w: number;
  h: number;
  shown: boolean;
  off: boolean;
  locked: boolean;
  text: string | null;
  value: number | string | boolean | null;
}

/** The game's interface as it is laid out now. */
export interface UiTree {
  step: number;
  /** The node that has the focus, by its name (its id when it has none); null: none has. */
  focus: string | null;
  /** The modal node that shuts the others out, when one is shown. */
  modal: string | null;
  nodes: UiNode[];
}

/** Reads the game's interface (`ui.tree`). An engine from before it refuses with E0412. */
export async function readUiTree(): Promise<UiTree> {
  return JSON.parse(await call(commands.engineRead("ui.tree", "{}"))) as UiTree;
}

/**
 * Gives a node (its name or id) the interface's focus. The answer says where the focus is
 * now: not on a node that cannot have it (hidden, off, a box, shut out by a modal node).
 */
export function focusUi(entity: string): Promise<EngineUiFocus> {
  return call(commands.engineUiFocus(entity));
}

/**
 * A file of the change on trial as text: the kept text (`before`) and the text on disk
 * (`after`), null on the side the file is not there, with the lines put in and taken out.
 * `text` false (a picture, a sound, a text too long): no text and no counts. Thrown for a
 * file that does not differ from the kept one.
 */
export function trialText(path: string): Promise<EngineTrialText> {
  return call(commands.engineTrialText(path));
}

/** Every file on trial with its "+N −M" (null for a file that is not text), in path order. */
export function trialCounts(): Promise<EngineTrialCount[]> {
  return call(commands.engineTrialCounts());
}

/**
 * "+2 −1" for a file's counts, as the frame writes them: a side with no lines is left out
 * ("+2", "−1"), and a file that differs in no line (only in its lines' ends) is "+0 −0".
 * Null when it has none (not text). The one place the counts are worded.
 */
export function countsText(counts: { added: number | null; removed: number | null }): string | null {
  if (counts.added == null || counts.removed == null) return null;
  const sides = [counts.added > 0 ? `+${counts.added}` : "", counts.removed > 0 ? `−${counts.removed}` : ""];
  return sides.filter(Boolean).join(" ") || "+0 −0";
}

/**
 * "Not this one": only these files (paths in the game's folder, or whole paths) are put back
 * from the kept game. A changed file gets its kept bytes, an added one is removed, a removed
 * one comes back; the rest stay on trial. Answers which files they were and how each
 * differed, and the one undoable step (`step`, of kind `putBack`) that `moveStep("undo")`
 * takes back: the files are on disk and on trial again as they were, to the byte. A path that
 * is not on trial is left out; with none on trial nothing is done and `step` is 0.
 */
export function putBackFiles(paths: readonly string[]): Promise<EngineTrialDecided> {
  return call(commands.engineTrialDiscardFiles([...paths]));
}

/**
 * Keeps only these files as the game; the rest stay on trial. One undoable step (`step`, of
 * kind `kept`): undone, the kept copy is as it was and the files are on trial again; nothing
 * on disk moves. The answer is `putBackFiles`'s.
 */
export function keepFiles(paths: readonly string[]): Promise<EngineTrialDecided> {
  return call(commands.engineTrialKeepFiles([...paths]));
}

/**
 * Where one change of a file on trial stands, lines from 1: its lines in the text on disk
 * (`at`, `added`) and the kept lines they stand for (`was`, `removed`). A `Hunk` of
 * trialDiff.ts is one, with its `removed` lines counted.
 */
export type TrialPlace = Omit<EngineTrialPlace, "removed"> & { removed: number | readonly string[] };

const placeOf = (place: TrialPlace): EngineTrialPlace => ({
  at: place.at,
  added: place.added,
  was: place.was,
  removed: typeof place.removed === "number" ? place.removed : place.removed.length,
});

/**
 * "Not this one" for one change of a text file on trial: the kept lines return in the file on
 * disk (the running game takes it as it takes any save), and the file's other changes stay on
 * trial. The file's last change put back leaves it off the trial, as the kept one to the byte.
 * One undoable step (`putBack`), as `putBackFiles` answers it. The place is the change as the
 * texts were when it was read: a change keeps that name while the file's other changes are
 * decided one by one (the host follows it to where it stands now). Thrown, with nothing
 * written and no step, when the place is no longer a change of the file ("… is no longer as
 * it was when this change was read …": the file was written since, or the change is decided
 * already), when the file is not on trial, or is not text.
 */
export function putBackChange(path: string, place: TrialPlace): Promise<EngineTrialDecided> {
  return call(commands.engineTrialDiscardChange(path, placeOf(place)));
}

/**
 * Keep for one change of a text file on trial: the kept copy gains its lines and nothing on
 * disk moves; the file's other changes stay on trial. One undoable step (`kept`). Refused as
 * `putBackChange` is.
 */
export function keepChange(path: string, place: TrialPlace): Promise<EngineTrialDecided> {
  return call(commands.engineTrialKeepChange(path, placeOf(place)));
}

/** What Undo would take back now: the step on top of the undo stack. */
export type NextUndo = {
  step: number;
  /** `kept` and `putBack` are decisions on a change (the app says "Undo: kept …", "Undo: put back …"). */
  kind: "kept" | "putBack" | "value" | "thing" | "files" | "renamed" | "file:scene" | "file:script" | (string & {});
  /** The files of the step, paths in the game's folder; for a value or a thing, its file. */
  files: string[];
  /** How many steps can be undone, this one among them. */
  undo: number;
  /** What a step of `files` was for, when whoever noted it said: `removed`, `accepted`. */
  what: string | null;
};

/** The step Undo would take back, or null when there is nothing to undo. */
export async function nextUndo(): Promise<NextUndo | null> {
  const next = await call(commands.engineSteps());
  if (!next.kind) return null;
  return { step: next.step, kind: next.kind, files: next.files, undo: next.undo, what: next.what ?? null };
}

/**
 * Every step of the undo stack with its kind and files: first the ones Undo can reach, the
 * next one first (`fromTop` 0, then 1 for the one after it), then the undone ones Redo can
 * reach (`undone` true, `fromTop` counted from the next redo). Steps are only ever undone
 * from the top: a row whose step has `fromTop` N is reached after N other undos.
 */
export function steps(): Promise<EngineStepNoted[]> {
  return call(commands.engineStepsList());
}

/**
 * Takes the step `step` (as `engineFilesStep` numbered it) off the undo stack, when it is the
 * top one and nothing was written under it: every file it noted is still as it was, to the
 * byte. For a step noted before a change the engine then refused (an Accept, a removal).
 * False, and the stack as it was, for any other step.
 */
export function forgetStep(step: number): Promise<boolean> {
  return call(commands.engineStepForget(step));
}

/** Every place in the game that names a file: what to show before it is renamed or removed. */
export function projectRefs(file: string): Promise<EngineProjectRefs> {
  return call(commands.engineProjectRefs(file));
}

/**
 * Removes a file from the game (the project file's lists, then the file). The engine refuses
 * (E0446) while anything else names it. Not a step of the undo stack by itself: note the
 * file and the project file first (`engineFilesStep`) for an undo that puts them back.
 */
export function removeProjectFile(file: string): Promise<EngineProjectRemoved> {
  return call(commands.engineProjectRemove(file));
}

/**
 * Renames or moves a file and writes its new name wherever the game names it. `dry` answers
 * what would be done and changes nothing; `force` renames although some places cannot be
 * written over, and answers them as `left`. `change` numbers it for `undoProjectChange`.
 * A rename made is also one step of the undo stack (`step` in the answer, kind `renamed`):
 * `moveStep("undo")` takes it back as `undoProjectChange` does, and either moves the other.
 */
export function renameProjectFile(
  from: string,
  to: string,
  how: { dry?: boolean; force?: boolean } = {},
): Promise<EngineProjectRenamed> {
  return call(commands.engineProjectRename(from, to, how.dry ?? false, how.force ?? false));
}

/** Takes back the latest rename (or `change`, when it is the latest), byte for byte. */
export function undoProjectChange(change?: number): Promise<EngineProjectChange> {
  return call(commands.engineProjectUndo(change ?? null));
}

/** Makes again the rename last taken back. */
export function redoProjectChange(change?: number): Promise<EngineProjectChange> {
  return call(commands.engineProjectRedo(change ?? null));
}

/** Whether a refusal says the engine has no such command (E0412): it is from before it. */
export function engineLacks(refusal: unknown): boolean {
  return /^E0412\b/.test(errorText(refusal));
}
