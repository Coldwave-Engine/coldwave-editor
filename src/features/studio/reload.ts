/**
 * Saved game files reach the running game: a script is sent to it as saved, and a change
 * to the project file or the scene loads the game again from disk. Driven by the editor's
 * save event and the file watcher, so edits made outside the editor (an agent's) count too.
 * A file of the game that is gone (an added script put back, a scene deleted) loads the game
 * again too: the engine has no way to drop one script as it runs, and loading says truthfully
 * what the files are now, or why the game no longer loads from them.
 */
import { onEditorEvent } from "@/editor/api";
import { call, commands, onIdeEvent } from "@/platform/ipc";
import { noteGameSave } from "./gameSaves";
import { isOwnContent } from "./tweaks";
import { projectFolder, projectPath, relativeTo, savedFile } from "./model";
import { go, playsOn, readPause, usePause } from "./pause";
import { answered, play, refreshGame, reloadScript, resetGame, startGame, useStudio } from "./store";

/**
 * The text the game has of each script: as it loaded it from disk when it started, then as
 * last sent. A save reported twice (editor and watcher) is sent once, and a file reported
 * with the text the game already has (a newer date, a copied folder) is not a change.
 */
const sent = new Map<string, string>();

/**
 * The text the game loaded of its project file and its scene, by path, the same way: a folder
 * just made is reported by the watcher, every file "created", a moment after the game started
 * from those very files (Make it and play), and that is no change to load the game again for.
 */
const loaded = new Map<string, string>();

/** Reads a file of the game once, as it started with it, unless a newer text came meanwhile. */
function readOnce(project: string, path: string, into: Map<string, string>, key: string): void {
  void call(commands.fsReadText(path)).then(
    (text) => {
      // A save that came meanwhile is newer than what was read.
      if (useStudio.getState().project === project && !into.has(key)) into.set(key, text);
    },
    () => {},
  );
}

/** A game that has just started has its scripts, project file and scene as they are on disk: they are read once. */
useStudio.subscribe((s, was) => {
  const project = s.project;
  if (s.phase !== "ready" || !project) return;
  const fresh = !(was.phase === "ready" && s.project === was.project);
  if (fresh) {
    sent.clear();
    loaded.clear();
    for (const name of s.info?.scripts ?? []) {
      const path = projectPath(project, name);
      if (path) readOnce(project, path, sent, name);
    }
    readOnce(project, project, loaded, project);
  }
  // The scene is known a moment after the game is ready, and another one opened is loaded from its file.
  const scene = s.scene && projectPath(project, s.scene);
  if (scene && (fresh || s.scene !== was.scene) && !loaded.has(scene)) readOnce(project, scene, loaded, scene);
});
let resetQueued = false;
let startQueued = false;

/**
 * A script was saved while one is held at a line: the engine takes it when the step is
 * over. Held at a breakpoint, the card says so. Held where it raised an error, the save is
 * the answer to it: the step is let go, and the game goes on with what was saved.
 */
async function savedInStop(): Promise<void> {
  const project = useStudio.getState().project;
  const held = await readPause();
  if (useStudio.getState().project !== project || held?.reason !== "error") return;
  // The step ends in the error it stopped on, which the save has answered.
  await go("continue").catch(() => {});
  if (useStudio.getState().project !== project) return;
  answered();
  if (playsOn()) await play();
  else await refreshGame();
}

export async function fileSaved(path: string): Promise<void> {
  const { phase, project, info, scene, problemAt } = useStudio.getState();
  // A game that would not start is tried again when one of its files is saved.
  if (phase === "stopped" && problemAt === "start" && project) {
    if (startQueued || relativeTo(projectFolder(project), path) === null) return;
    startQueued = true;
    await Promise.resolve();
    startQueued = false;
    sent.clear();
    await startGame();
    return;
  }
  if (phase !== "ready" || !project || !info) return;
  const what = savedFile(path, { project, scripts: info.scripts, scene });
  if (!what) return;
  if (what.kind === "scene") {
    const text = await call(commands.fsReadText(path)).catch(() => null);
    // A value the person set by hand, written back: the running game has it already.
    const own = await isOwnContent(path);
    // Another text on disk is another game to whatever read the files before (gameSaves.ts),
    // also when the running game has the value already.
    if (loaded.get(path) !== (text ?? undefined)) noteGameSave();
    if (text !== null && (own || loaded.get(path) === text)) {
      loaded.set(path, text);
      return;
    }
    if (text !== null) loaded.set(path, text);
    else loaded.delete(path);
    if (resetQueued) return;
    resetQueued = true;
    // One reset for a burst of changes (the editor's save and the watcher's report of it).
    await Promise.resolve();
    resetQueued = false;
    await resetGame();
    return;
  }
  let source: string;
  try {
    source = await call(commands.fsReadText(path));
  } catch {
    return;
  }
  if (sent.get(what.name) === source) return;
  sent.set(what.name, source);
  noteGameSave();
  const script = what.name;
  const stoppedAtStep = useStudio.getState().problemAt === "step";
  // Held before the save, not by a stop that arrives while the save is on its way.
  const held = usePause.getState().pause !== null;
  const reload = await reloadScript(script, source);
  if (!reload) return;
  if (held) {
    await savedInStop();
    return;
  }
  // A script that stopped the game and now loads: the game goes on.
  if (reload.ok && stoppedAtStep) await play();
  // The thread says it, on the rail and in its last line, in either layout: a message over
  // the corner would only cover what the person is about to press.
}

/**
 * A file the watcher says was removed. When it is one the running game has (a script it
 * loaded, its scene, the project file) and it is truly gone (a save that replaces the file
 * reports it removed and made in one breath), the game is loaded again from its files: it
 * runs without the script when the project file no longer lists it, and says the engine's
 * refusal when the files no longer make a game.
 */
export async function fileRemoved(path: string): Promise<void> {
  const { phase, project, info, scene } = useStudio.getState();
  if (phase !== "ready" || !project || !info) return;
  const what = savedFile(path, { project, scripts: info.scripts, scene });
  if (!what) return;
  const there = await call(commands.fsReadText(path)).then(
    () => true,
    () => false,
  );
  if (there || useStudio.getState().project !== project) return;
  if (what.kind === "script") sent.delete(what.name);
  noteGameSave();
  if (resetQueued) return;
  resetQueued = true;
  // One reset for a burst: the project file that lists it is most often written in the same breath.
  await Promise.resolve();
  resetQueued = false;
  await resetGame();
}

export function installReloadOnSave(): () => void {
  const offEditor = onEditorEvent((e) => {
    if (e.type === "docSaved") void fileSaved(e.path);
  });
  const offFiles = onIdeEvent("fsChanged", (e) => {
    for (const path of [...e.created, ...e.modified]) void fileSaved(path);
    for (const path of e.removed) void fileRemoved(path);
  });
  return () => {
    offEditor();
    offFiles();
    sent.clear();
    loaded.clear();
  };
}

/** Test helper. */
export function resetReloadOnSave() {
  sent.clear();
  loaded.clear();
  resetQueued = false;
  startQueued = false;
}
