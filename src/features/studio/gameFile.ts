/**
 * A file of the game renamed, looked up and removed, through the engine: what the card asks
 * first (`project.refs`, a dry `project.rename`) and what is done, with the game's window
 * brought to what the engine did. A rename is the engine's own change, taken back and made
 * again by its number (`project.undo`, `project.redo`); a removal is one step of the game's
 * undo stack, noted before the engine deletes anything.
 */
import { create } from "zustand";
import { forgetRenamed, noteRenamed } from "./renames";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import type { EngineProjectRef, EngineProjectRefs, EngineProjectRemoved, EngineProjectRenamed } from "@/platform/ipc";
import { call, commands } from "@/platform/ipc";
import { shortcutLabel } from "@/platform/keymap";
import { useEditorStatus } from "@/editor/core/controller";
import { editorService, notifications } from "@/workbench/contributions";
import { refreshInfo } from "./adding";
import {
  engineLacks,
  projectRefs,
  redoProjectChange,
  removeProjectFile,
  renameProjectFile,
  undoProjectChange,
} from "./door";
import { setStudioLayout, useStudioLayout } from "./layout";
import { loadLibrary, pickFile, useLibrary } from "./library";
import { errorText, projectFolder, relativeTo } from "./model";
import { passingNote } from "./passingNote";
import { resetGame, useStudio } from "./store";
import { beforeWriting, onRenameStep, refreshSteps, useTrial } from "./trial";

/**
 * What the card is about: a file of the game; or, looked up with `refs` given, any name of the
 * game (a part, a field, an action), its places as the engine found them (`graph.uses`).
 */
export type FileAsk = { mode: "rename" | "named" | "remove"; file: string; refs?: EngineProjectRef[] };

/** The card that is open about a file of the game, if one is; what the engine refused, said on it; and whether it is being done. */
export const useFileCard = create<{ ask: FileAsk | null; refused: string | null; busy: boolean }>(() => ({
  ask: null,
  refused: null,
  busy: false,
}));

export function askFile(mode: FileAsk["mode"], file: string): void {
  useFileCard.setState({ ask: { mode, file }, refused: null, busy: false });
}

/** The card that lists every place the game names `name`, as they were found. */
export function askUses(name: string, refs: EngineProjectRef[]): void {
  useFileCard.setState({ ask: { mode: "named", file: name, refs }, refused: null, busy: false });
}

export function closeFileCard(): void {
  useFileCard.setState({ ask: null, refused: null, busy: false });
}

/** Does what the card asked for; the card shuts when it is done, and says the refusal when it is not. */
export async function fromCard(doing: () => Promise<string | null>): Promise<void> {
  if (useFileCard.getState().busy) return;
  useFileCard.setState({ busy: true, refused: null });
  const refused = await doing();
  if (refused === null) return closeFileCard();
  if (useFileCard.getState().ask) useFileCard.setState({ busy: false, refused });
  else notifications().notify({ level: "error", title: refused });
}

/** The project file's name in the game's folder (`game.toml`). */
export function projectFileName(): string | null {
  const { project } = useStudio.getState();
  return project ? project.replace(/\\/g, "/").slice(projectFolder(project).length + 1) : null;
}

/** The file a command with no argument is about: the one in front in Code, else the one picked among the assets. */
export function fileAtHand(): string | null {
  const { project } = useStudio.getState();
  if (!project) return null;
  const front = useEditorStatus.getState().status?.path ?? null;
  const inFront =
    front && useStudioLayout.getState().layout === "code" ? relativeTo(projectFolder(project), front) : null;
  return inFront ?? useLibrary.getState().picked;
}

/** What the engine says to an engine's question it is too old for, in the editor's words. */
export const OLDER_ENGINE = "This engine is from before it could do this. A newer engine can.";

/** A refusal as the card says it: the engine's own words, or that the engine is too old to be asked. */
export function refusalWords(refusal: unknown): string {
  return engineLacks(refusal) ? tx(OLDER_ENGINE) : errorText(refusal);
}

/** Where the game names `file`; thrown in the engine's words. */
export function whereNamed(file: string): Promise<EngineProjectRefs> {
  return projectRefs(file);
}

/**
 * What renaming `from` to `to` would do, with nothing changed: the names written over and
 * the places left as they are (asked with `force`, so the engine lists them instead of
 * refusing; the rename itself is then sent with `force` only if the person goes on).
 */
export function renameWould(from: string, to: string): Promise<EngineProjectRenamed> {
  return renameProjectFile(from, to, { dry: true, force: true });
}

/** The project file's lists that name the game's files, as the engine's project.remove knows them. */
const LISTS = ["scenes", "scripts", "libraries", "data", "images", "sounds", "fonts", "models"];

/** A place that names the file and stands in another file than the project file's lists can let go. */
export function holdsIt(ref: EngineProjectRef, projectFile: string | null): boolean {
  // The project file's lists let a file go (project.remove takes it out of them); any other key
  // of it does not: `scene`, the scene the game starts in, or `recording`, the run its test plays.
  if (ref.path !== projectFile) return true;
  const key = /^\s*([\w.-]+)\s*=/.exec(ref.text ?? "")?.[1];
  return key !== undefined && !LISTS.includes(key);
}

/**
 * What the engine's places for a file come to, for removing it. A script's call whose name is
 * made as the script runs is listed for every file of its kind (the engine cannot follow it, and
 * never guesses): it may load this file, and is not a use of it. `maybe` are those; `holding`
 * the places that do name the file and that the project file's lists cannot let go; `listed`
 * how many of the project file's lists name it.
 */
export function namedHow(refs: readonly EngineProjectRef[], projectFile: string | null) {
  const maybe = refs.filter((ref) => ref.followed === false);
  const certain = refs.filter((ref) => ref.followed !== false);
  const holding = certain.filter((ref) => holdsIt(ref, projectFile));
  return { certain, maybe, holding, listed: certain.length - holding.length };
}

/**
 * The window after the engine moved files: tabs, the files, the game. `reloaded` false: the
 * game no longer loads from its files and runs on as it was, so it is not started again here.
 */
async function afterMoves(moved: readonly { from: string; to: string }[], reloaded: boolean): Promise<string> {
  const { project, selection: picked } = useStudio.getState();
  if (!project) return "";
  const folder = projectFolder(project);
  const front = useEditorStatus.getState().status?.path ?? null;
  // The keys stay where they were: a rename undone from the keys over the game leaves the next
  // key (Redo) to the game, not to the text of the tab that follows the file.
  const typing = !!document.activeElement?.closest("[contenteditable]");
  for (const one of moved) {
    const was = `${folder}/${one.from}`;
    // A file that went by another name has no tab under the old one; the one in front is opened again.
    // oxlint-disable-next-line no-await-in-loop -- each moved file's tab is closed, and reopened under its new name, before the next
    await editorService().closePath?.(was);
    // oxlint-disable-next-line no-await-in-loop -- each moved file's tab is closed, and reopened under its new name, before the next
    if (front === was) await editorService().openFile(`${folder}/${one.to}`, { focus: typing });
    if (useLibrary.getState().picked === one.from) pickFile(one.to);
  }
  if (reloaded) await resetGame();
  await refreshInfo();
  await loadLibrary();
  // The engine's ids are new with the game loaded again: the pick follows its thing by name, or is let go, in words.
  return picked && !useStudio.getState().selection
    ? ` ${tx("The thing that was picked is not in the game as loaded: nothing is picked.")}`
    : "";
}

// A rename taken back or made again by Undo and Redo: the window follows it as it does by the note's button.
onRenameStep(async (moved, reloaded) => void (await afterMoves(moved, reloaded)));

/** What a note says of the game after its files changed: loaded again at step 0, or why it was not. */
const gameSays = (reloaded: boolean | undefined): string =>
  reloaded
    ? tx("The game was loaded again from its files: it is at step 0.")
    : tx("The game does not load from its files as they are now: it runs on as it was.");

/** A rename, or its taking back, said in the dock and let pass, with the way to undo it. */
function renamedNote(title: string, body: string, action: { label: string; run: () => void }): void {
  passingNote({ title, body, action });
}

/** Why the game did not load after its files changed, said once, in the engine's words. */
function noteProblem(problem: string | null): void {
  if (problem) notifications().notify({ level: "warning", title: tx("The game did not load again"), body: problem });
}

/** Renames `from` to `to`. Null when done; else why not, in the engine's words. */
export async function renameFile(from: string, to: string, force: boolean): Promise<string | null> {
  try {
    const done = await renameProjectFile(from, to, { force });
    noteRenamed(done.from, done.to);
    const pick = await afterMoves(done.moved ?? [], done.reloaded === true);
    // The rename is a step of the game's undo stack, and put what Redo could reach out of it.
    await refreshSteps();
    const names = done.rewrote?.length ?? 0;
    const left = done.left?.length ?? 0;
    const says = [
      names === 1 ? tx("1 name written over.") : tx`${names} names written over.`,
      left === 0 ? "" : left === 1 ? tx("1 place left as it is.") : tx`${left} places left as they are.`,
      gameSays(done.reloaded) + pick,
    ];
    renamedNote(tx`Renamed ${done.from} to ${done.to}`, says.filter(Boolean).join(" "), {
      label: tx("Take the rename back"),
      run: () => void executeAction("studio.file.renameBack", { change: done.change }),
    });
    noteProblem(done.problem);
    return null;
  } catch (e) {
    return refusalWords(e);
  }
}

/** Takes back the latest rename (the one numbered `change`), every file byte for byte. */
export async function takeRenameBack(change?: number): Promise<void> {
  try {
    const back = await undoProjectChange(change);
    forgetRenamed(back.to);
    const pick = await afterMoves(back.moved ?? [], back.reloaded === true);
    // The host moved the rename's step with it: Redo has it now.
    await refreshSteps();
    renamedNote(
      tx`${back.from} has its name back`,
      `${tx("Every file is as it was before the rename.")} ${gameSays(back.reloaded)}${pick}`,
      {
        label: tx("Rename it again"),
        run: () => void executeAction("studio.file.renameAgain", { change: back.change }),
      },
    );
    noteProblem(back.problem);
  } catch (e) {
    notifications().notify({ level: "error", title: tx("The rename was not taken back"), body: refusalWords(e) });
  }
}

/** Makes again the rename last taken back. */
export async function renameAgain(change?: number): Promise<void> {
  try {
    const again = await redoProjectChange(change);
    noteRenamed(again.from, again.to);
    const pick = await afterMoves(again.moved ?? [], again.reloaded === true);
    await refreshSteps();
    renamedNote(tx`Renamed ${again.from} to ${again.to} again`, gameSays(again.reloaded) + pick, {
      label: tx("Take the rename back"),
      run: () => void executeAction("studio.file.renameBack", { change: again.change }),
    });
    noteProblem(again.problem);
  } catch (e) {
    notifications().notify({ level: "error", title: tx("The rename was not made again"), body: refusalWords(e) });
  }
}

/**
 * Removes `file` from the game: one step, so undo puts the file and the project file back
 * byte for byte. Null when done; else why not, in the engine's words, with nothing changed.
 */
export async function removeFile(file: string): Promise<string | null> {
  const { project } = useStudio.getState();
  const projectFile = projectFileName();
  if (!project || !projectFile) return tx("The game is not running.");
  try {
    // The step is noted first: it holds the files as they are before the engine touches them.
    await beforeWriting([file, projectFile], "removed");
  } catch (e) {
    return refusalWords(e);
  }
  const refuse = async (e: unknown) => {
    // Nothing was removed: the step noted for it holds nothing, and is taken off the stack.
    await call(commands.engineTrialUndo()).catch(() => null);
    await refreshSteps();
    return refusalWords(e);
  };
  let removed: Pick<EngineProjectRemoved, "file" | "project" | "wrote">;
  try {
    removed = await removeProjectFile(file);
  } catch (e) {
    // The engine refuses a file that a script's made name may load, as it refuses one that is
    // named. Named by nothing (not a list of the project file either), it is the person's to
    // remove knowing that: the file is deleted here, inside the step already noted.
    const places = /^E0446/.test(errorText(e)) ? await whereNamed(file).catch(() => null) : null;
    const how = places ? namedHow(places.refs, projectFile) : null;
    if (!how || how.certain.length > 0 || how.maybe.length === 0) return refuse(e);
    const path = `${projectFolder(project)}/${file}`;
    const onTrial = useTrial.getState().changes.some((change) => change.path === file);
    try {
      await call(commands.fsDelete(path));
    } catch (gone) {
      return refuse(gone);
    }
    // The person's own Remove is theirs, done with Undo, never a change on trial: the kept copy
    // lets the file go too (as the host does for one the engine removes), unless an agent's
    // change to it is on trial, which stays that change's to decide.
    if (!onTrial) await call(commands.engineTrialKeep([path])).catch(() => null);
    removed = { file, project: projectFile, wrote: [] };
  }
  await editorService().closePath?.(`${projectFolder(project)}/${file}`);
  if (useLibrary.getState().picked === file) pickFile(null);
  const listed = (removed.wrote?.length ?? 0) > 0;
  // The engine does not change the running game: a file the project file listed is let go by loading it again.
  if (listed) await resetGame();
  await refreshInfo();
  await loadLibrary();
  const undo = shortcutLabel("studio.step.undo");
  const back = undo ? tx`Undo (${undo}) puts it back.` : tx("Undo puts it back.");
  passingNote({
    title: tx`Removed ${removed.file} from the game`,
    body: listed
      ? `${tx`It left the lists of ${removed.project ?? projectFile}, and the game was loaded again: it is at step 0.`} ${back}`
      : back,
  });
  return null;
}

/** Goes to a place that names a file: its line in Code, the caret where the name begins. */
export async function goToPlace(path: string, line: number, column: number): Promise<void> {
  const { project } = useStudio.getState();
  if (!project) return;
  setStudioLayout("code");
  await editorService().openFile(`${projectFolder(project)}/${path}`, {
    focus: true,
    selection: { line: Math.max(0, line - 1), col: Math.max(0, column - 1) },
  });
}
