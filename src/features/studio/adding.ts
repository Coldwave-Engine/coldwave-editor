/**
 * A new scene or script, added to the game: the engine writes its file beside the game's
 * others of its kind and its name into game.toml's list (`scenes`, `scripts`), and then
 * loads the game again from its files, which is how it takes them. A new scene is opened at
 * its start. A new script keeps the run: the game loaded again is played the input it was
 * given, back to the step it stood at; in Code the script opens in front, and in the Game
 * layout the window stays where the person was. One step: undo has the engine take it back
 * while it is still as the engine wrote it. From an engine that makes them, a scene can start
 * as a copy of another and a script with nothing in it; each is one step all the same.
 */
import { call, commands, type Adding, type EngineAdded } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { editorService } from "@/workbench/contributions";
import { useStudioLayout } from "./layout";
import { errorText } from "./model";
import { openScene, resetGame, switchEngine, useStudio } from "./store";
import { noteFileAdded, type TrialDecision } from "./trial";
import { fileStepWords } from "./undoWords";

/**
 * Asks the engine again what the game is (its scenes, its scripts), after its project file
 * changed; an answer that comes after another project was opened is not taken.
 */
export async function refreshInfo(): Promise<void> {
  const { phase, project } = useStudio.getState();
  if (phase !== "ready") return;
  const info = await call(commands.engineInfo()).catch(() => null);
  if (info && useStudio.getState().project === project) useStudio.setState({ info });
}

/** How a new file starts when not as the engine's stub: a scene as a copy of `from`, a script `empty`. */
export interface Start {
  from?: string | null;
  empty?: boolean;
}

/** Adds a scene or a script named `name`; null when done, else what stood in the way. */
async function added(adding: Adding, name: string, start: Start = {}): Promise<EngineAdded | string> {
  if (useStudio.getState().phase !== "ready") return tx("The game is not running.");
  try {
    const file = await call(commands.engineAdd(adding, name, start.from || null, start.empty ? true : null));
    await noteFileAdded(file.file);
    // The engine reads the project file when the game is loaded: load it again to take the new
    // file. A scene starts over (it opens at its start); a script keeps the run, played again
    // to the step the game stood at, as a move to another engine is.
    if (adding === "script") {
      // A script that changes what the game comes to starts it over; no other engine is named then.
      if ((await switchEngine())?.same === false) useStudio.setState({ moved: null });
    } else await resetGame();
    await refreshInfo();
    return file;
  } catch (e) {
    return errorText(e);
  }
}

/**
 * A new scene of the game, opened at its start: empty, or a copy of the scene `from` (as the
 * project names it) when the engine makes one; what stood in the way, or null.
 */
export async function addScene(name: string, from: string | null = null): Promise<string | null> {
  const file = await added("scene", name, { from });
  if (typeof file === "string") return file;
  await openScene(file.file);
  return null;
}

/**
 * A new script of the game, opened in front when Code is: with the engine's step and on_scene,
 * or `empty` when the engine makes one so; what stood in the way, or null.
 */
export async function addScript(name: string, empty = false): Promise<string | null> {
  const file = await added("script", name, { empty });
  if (typeof file === "string") return file;
  if (useStudioLayout.getState().layout === "code") await editorService().openFile(file.path, { focus: true });
  return null;
}

/**
 * What the rail says of a scene or script added to the game, and of a step of files undone or
 * redone: named by what the step had done (undoWords.ts), never as an Add when it was not one.
 */
export function fileMark(d: TrialDecision): string | null {
  if (d.kind === "fileAdded") return tx`Added ${d.files[0] ?? ""} to the game`;
  if (d.kind !== "fileBack" && d.kind !== "fileAgain") return null;
  return fileStepWords({ kind: d.kind, files: d.files, did: d.did }, tx);
}
