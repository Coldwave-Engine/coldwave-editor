import { clearBefore, showBefore } from "./trialBefore";
export { attachBefore } from "./trialBefore";
/**
 * A change on trial. The app keeps a copy of the game as the person last kept it; files
 * that differ from it since are on trial. The person's own saves in the editor are kept as
 * they are made. Anything else (an agent's edit, a tool) waits for Keep or Not this one,
 * and can be looked at beside the kept game: before | after, both under the same input.
 */
import { create } from "zustand";
import { onEditorEvent } from "@/editor/api";
import { editorService } from "@/workbench/contributions";
import { call, commands, onIdeEvent, type EngineTrialChange } from "@/platform/ipc";
import { useAgentTurns } from "@/workbench/agentTurns";
import { tx } from "@/platform/i18n";
import { onWrittenForThePerson, writtenForThePerson } from "./forThePerson";
import { onShown } from "./frames";
import { composerAtHand, useStudioLayout } from "./layout";
import { onValueGesture, onValueStep, resetTweaks, valueStepMoved, writingScenes } from "./tweaks";
import { projectFolder, sceneFile } from "./model";
import { usePause } from "./pause";
import { sayNotWritten, sayUnmoved } from "./unwritable";
import { refreshInfo } from "./adding";
import { beginComparison, refreshGame, resetGame, useStudio } from "./store";
import { changedByUndo } from "./textHistory";

export interface TrialState {
  /** Files that differ from the kept game. */
  changes: EngineTrialChange[];
  /** The kept game is shown beside the one on disk. */
  comparing: boolean;
  busy: boolean;
  /** Where the divider stands across the picture, 0 (all after) to 1 (all before). */
  divide: number;
  /** Why the last Keep, Not this one or comparison did not happen. */
  problem: string | null;
  /** Reloads (by their number) of a script the person had just saved in the editor. */
  yours: number[];
  /** What the person decided about changes on trial, oldest first: marks on the rail. */
  decisions: TrialDecision[];
  /** The last decision was Not this one, and its files can still be brought back. */
  canUndo: boolean;
  /** How many steps (values set, changes kept or put back) can be undone and redone. */
  undo: number;
  redo: number;
  /**
   * Undo or redo was pressed and the step it would take is a decision about a change (a Keep
   * or a Not this one): it is said on the rail first, and done when the same is pressed again.
   */
  asking: {
    number: number;
    kind: "kept" | "putBack";
    files: string[];
    step: number;
    /** Which key asked: redo of a decision is said first as undo of one is. */
    direction: "undo" | "redo";
  } | null;
  /**
   * The change on trial is an agent's turn's: when that turn began, and how many steps Undo
   * could take when its change came on trial. While the steps are still that many nothing of
   * the change was decided, and Undo takes back the whole turn as one step.
   */
  turn: { asked: number; top: number } | null;
}

/** What a step did to a thing by hand: took it out, copied it, put a part on it or took one off. */
export type ThingEdit = "removed" | "copied" | "added" | "partAdded" | "partRemoved";

export interface TrialDecision {
  id: number;
  /** For a thing step undone or redone: what the step had done. */
  what?: ThingEdit;
  /**
   * For a step of files undone or redone (`fileBack`, `fileAgain`): what the step had done,
   * so the words name it. `added` (a scene or script added to the game), `renamed` (`files`
   * are the name before, the name after, then the files written), `removed`, `accepted`, or
   * `written` when whoever noted the files did not say what for.
   */
  did?: string;
  /** The game's step when it was decided. */
  step: number;
  /** When it was decided, by the clock on the wall. */
  at: number;
  /**
   * When the agent's turn that made the change began: what ties the decision to a request,
   * however long after (and after however many other requests) it was decided. Not there
   * for a change no agent's turn made.
   */
  asked?: number;
  /** `unkept`: a Keep was undone. `valueBack`, `valueAgain`: a value set by hand, undone and redone. */
  kind:
    | "kept"
    | "putBack"
    | "broughtBack"
    | "unkept"
    | "valueBack"
    | "valueAgain"
    /** A thing taken out of the scene or copied by hand; and such an edit undone, redone. */
    | "removed"
    | "copied"
    /** A new thing made by hand: `files` names it, then the scene. */
    | "added"
    /** A part put on a thing or taken off it by hand: `files` names the thing, then the part. */
    | "partAdded"
    | "partRemoved"
    | "thingBack"
    | "thingAgain"
    /** A scene or script added to the game (`files` names it), and that undone, redone. */
    | "fileAdded"
    | "fileBack"
    | "fileAgain"
    /** The person edited a file that was on trial: it is theirs now, kept as it is. */
    | "yours";
  files: string[];
}

const empty: TrialState = {
  changes: [],
  comparing: false,
  busy: false,
  divide: 0.5,
  problem: null,
  yours: [],
  decisions: [],
  canUndo: false,
  undo: 0,
  redo: 0,
  asking: null,
  turn: null,
};
export const useTrial = create<TrialState>(() => empty);
const set = (patch: Partial<TrialState>) => useTrial.setState(patch);

/** A reload this soon after the person saved that script in the editor is the person's. */
export const SAVE_TO_RELOAD_MS = 5000;
/** When the person last saved each file in the editor, by path. */
const savedAt = new Map<string, number>();

/** A change that has been quiet this long is shown before and after by itself, once. */
export const OPENS_AFTER_MS = 1000;
/** A change that shows up this long after a turn ended is still that turn's. */
const TURN_TO_CHANGE_MS = 10_000;
const ASKED_SLACK_MS = 1500;
let opens: ReturnType<typeof setTimeout> | null = null;
/** The change now on trial was already shown, or the person closed the comparison. */
let offered = false;
let decided = 0;

/** When the turn that made the change now on trial began. */
let asked: number | null = null;

function decide(kind: TrialDecision["kind"], files: string[], what?: ThingEdit, did?: string) {
  stopAsking();
  const decision: TrialDecision = { id: ++decided, step: useStudio.getState().step, at: Date.now(), kind, files };
  if (asked !== null && (kind === "kept" || kind === "putBack")) decision.asked = asked;
  if (what) decision.what = what;
  if (did) decision.did = did;
  set({ decisions: [...useTrial.getState().decisions, decision], canUndo: kind === "putBack" });
}

/**
 * Some files of the change were decided by themselves (the drawer of changes): a mark on the
 * rail. `oneChange`: only one change of the file was decided, which the mark says.
 */
export function noteDecided(kind: "kept" | "putBack", files: string[], oneChange = false) {
  if (files.length) decide(kind, files, undefined, oneChange ? "change" : undefined);
}

/**
 * The person changed `file` (of the game's folder) by hand. Their edit wins: a file that
 * was on trial leaves the trial as it now is, and the rail says so once. What else is on
 * trial stays as it was.
 */
export async function ownEdit(file: string): Promise<void> {
  const { project } = useStudio.getState();
  const name = file.replace(/\\/g, "/");
  const folder = project ? projectFolder(project) : "";
  const inGame = name.startsWith(`${folder}/`) ? name.slice(folder.length + 1) : name;
  if (!useTrial.getState().changes.some((c) => c.path === inGame)) return;
  await call(commands.engineTrialKeep([`${folder}/${inGame}`])).catch(() => null);
  decide("yours", [inGame]);
  await refreshTrial();
}

/**
 * A thing was taken out or copied by hand, or the part `part` was put on it or taken off:
 * a mark on the rail, like a value set.
 */
export function noteThingStep(kind: ThingEdit, name: string, scene: string, step: number, part?: string) {
  const of = part === undefined ? [name] : [name, part];
  thingSteps.set(step, { kind, of });
  // The thing first: the rail names it. The file is said when the mark is pointed at.
  decide(kind, [...of, scene]);
}

/** A scene or script was added to the game: a mark on the rail, and one step to undo. */
export async function noteFileAdded(file: string): Promise<void> {
  decide("fileAdded", [file]);
  await refreshSteps();
}

/** What each thing step did and to which thing (and part of it), by the host's step number. */
const thingSteps = new Map<number, { kind: ThingEdit; of: string[] }>();

/** How long "press again" waits for the second press. */
export const ASKS_FOR_MS = 6000;
let asks: ReturnType<typeof setTimeout> | null = null;

function stopAsking() {
  if (asks) clearTimeout(asks);
  asks = null;
  if (useTrial.getState().asking) set({ asking: null });
}

/** Asks the host how many steps can be undone and redone. */
/**
 * Files the editor writes itself (a sheet brought in, its clips in the project file, its source
 * note) are one step of the game's one undo stack: call this with their paths, relative to the
 * game's folder, before the first write. ⌘Z puts each back byte for byte, a file that was not
 * there goes, and redo writes them again. Returns the step's number. `what` says in one word
 * what the files are written for (`removed`, `accepted`, `brought`), so that undo and redo
 * name it; the host names its own steps of files the same way (`clip`, `tuning`).
 */
export async function beforeWriting(
  paths: readonly string[],
  what?: "removed" | "accepted" | "brought" | "made",
): Promise<number> {
  const step = await call(commands.engineFilesStep([...paths]));
  // Best effort: a step nobody named is still undone, and is worded by its files.
  if (what) await Promise.resolve(call(commands.engineStepWhat(step, what))).catch(() => false);
  await refreshSteps();
  return step;
}

/** The step a redo would take now; null when there is none, or the host cannot say. */
async function nextRedo(): Promise<{ kind: string; step: number; files: string[] } | null> {
  try {
    const all = await call(commands.engineStepsList());
    return all.find((one) => one.undone && one.fromTop === 0) ?? null;
  } catch {
    return null;
  }
}

const filesMoved = new Set<(files: readonly string[], undone: boolean) => void>();

/** Told when a step of files the editor wrote is undone or redone (the Assets panel reads its files again). */
export function onFilesStep(listener: (files: readonly string[], undone: boolean) => void): () => void {
  filesMoved.add(listener);
  return () => void filesMoved.delete(listener);
}

type Moved = readonly { from: string; to: string }[];
const renameMoved = new Set<(moved: Moved, loaded: boolean) => void | Promise<void>>();

/**
 * Told when undo or redo moved a rename (gameFile.ts follows it: tabs, the files, the game):
 * each file moved, from its name before to its name now, and whether the engine loaded the
 * game again. Nothing moved when the step changed nothing.
 */
export function onRenameStep(listener: (moved: Moved, loaded: boolean) => void | Promise<void>): () => void {
  renameMoved.add(listener);
  return () => void renameMoved.delete(listener);
}

export async function refreshSteps(): Promise<void> {
  const steps = await call(commands.engineSteps()).catch(() => null);
  if (steps) set({ undo: steps.undo, redo: steps.redo });
}

/** After a file changes, the list is asked for once things are quiet. */
export const SETTLE_MS = 250;

let following = false;
let behind = false;

const message = (e: unknown) => (e instanceof Error ? e.message : String((e as { message?: unknown })?.message ?? e));

/** A step or a decision the host refused: the trial's line says why, and the dock too when the folder cannot be written. */
function refused(e: unknown): void {
  set({ problem: message(e) });
  sayNotWritten(e);
}

/**
 * Whether a change of this game was seen going on trial here and is still undecided:
 * remembered from one run of the app to the next, so a change left waiting waits on.
 */
const waitingKey = (project: string) => `studio.trial.waiting:${project}`;
function waiting(project: string, now?: boolean): boolean {
  try {
    if (now === true) localStorage.setItem(waitingKey(project), "1");
    else if (now === false) localStorage.removeItem(waitingKey(project));
    return localStorage.getItem(waitingKey(project)) !== null;
  } catch {
    return false;
  }
}
/** The game has just been opened: its changes have not been asked for yet. */
let meeting = false;

export async function refreshTrial(): Promise<void> {
  await writtenForThePerson();
  const { phase, project } = useStudio.getState();
  if (phase !== "ready") return;
  try {
    let changes = await call(commands.engineTrialChanges());
    // What changed while the game was not open here is nobody's request to judge: the game
    // as it is found is the game. Only a change left waiting earlier still waits.
    if (project && meeting) {
      meeting = false;
      if (changes.length > 0 && !waiting(project)) {
        const folder = projectFolder(project);
        await call(commands.engineTrialKeep(changes.map((c) => `${folder}/${c.path}`)));
        changes = await call(commands.engineTrialChanges());
      }
    }
    if (project) waiting(project, changes.length > 0);
    // A change belongs to the turn it appeared in: an agent at work, or one just done.
    if (changes.length > 0 && useTrial.getState().changes.length === 0) {
      const turns = useAgentTurns.getState();
      const recent = turns.endedMs !== null && Date.now() - turns.endedMs < TURN_TO_CHANGE_MS;
      asked = turns.working.size > 0 || recent ? turns.began : null;
      set({ turn: asked === null ? null : { asked, top: useTrial.getState().undo } });
    }
    // Only a change that was not there before shows itself: the person's own step on a
    // game with something on trial adds nothing, and opens nothing.
    const had = new Set(useTrial.getState().changes.map((c) => c.path));
    const grew = changes.some((c) => !had.has(c.path));
    set({ changes });
    // A change needs its place to wait: the conversation's foot.
    if (changes.length > 0) composerAtHand();
    if (changes.length === 0) {
      offered = false;
      if (useTrial.getState().turn) set({ turn: null });
      if (useTrial.getState().comparing) await stopComparing();
      return;
    }
    if (offered || opens || !grew) return;
    // While an agent works its change is half made; the end of its turn shows it. A change
    // nobody announced (a tool, another editor) shows itself once the files are quiet.
    opens = setTimeout(() => {
      opens = null;
      if (useAgentTurns.getState().working.size === 0) offer();
    }, OPENS_AFTER_MS);
  } catch {
    // The list stays as it was; the next change asks again.
  }
}

/**
 * Shows the change before and after by itself, once, unless the person is at the keys of
 * the game or looking at its code.
 */
function offer() {
  const trial = useTrial.getState();
  if (offered || trial.comparing || trial.changes.length === 0) return;
  // Not over a script held at a line: the change waits behind the stop, and so does its picture.
  if (usePause.getState().pause) return;
  if (useStudio.getState().keyboard || useStudioLayout.getState().layout !== "studio") return;
  void toggleComparing();
}

/** Shows the kept game beside the one on disk, or stops showing it. */
export async function toggleComparing(): Promise<void> {
  const state = useTrial.getState();
  if (state.busy) return;
  offered = true;
  if (state.comparing) return stopComparing();
  // The picture of before is made by playing, which a script held at a line does not let happen.
  if (state.changes.length === 0 || usePause.getState().pause) return;
  set({ busy: true, problem: null });
  const before = await beginComparison();
  if (before) {
    set({ comparing: true });
    await showBefore(before);
  }
  set({ busy: false });
}

export async function stopComparing(): Promise<void> {
  set({ comparing: false });
  clearBefore();
  await call(commands.engineTrialEnd()).catch(() => false);
}

/** The change is the game now. */
export async function keepChange(): Promise<void> {
  if (useTrial.getState().busy) return;
  set({ busy: true, problem: null });
  try {
    const files = useTrial.getState().changes.map((c) => c.path);
    await call(commands.engineTrialKeep(null));
    set({ changes: [], comparing: false });
    if (files.length) decide("kept", files);
    asked = null;
    await refreshSteps();
  } catch (e) {
    refused(e);
  }
  set({ busy: false });
}

/** The files go back to the kept game; the running game takes them as it takes any save. */
export async function discardChange(): Promise<void> {
  if (useTrial.getState().busy) return;
  set({ busy: true, problem: null });
  try {
    const files = await call(commands.engineTrialDiscard());
    set({ changes: [], comparing: false });
    if (files.length) decide("putBack", files);
    asked = null;
    await refreshSteps();
  } catch (e) {
    refused(e);
  }
  set({ busy: false });
}

/** Whether Undo takes back an agent's whole turn now: its change is on trial and nothing of it was decided. */
export const turnUndoable = (s: TrialState = useTrial.getState()) =>
  s.turn !== null && s.changes.length > 0 && s.undo === s.turn.top;

/**
 * Takes back everything the agent's turn changed, before any of it was decided: every file of
 * the change on trial is put back as it was kept, in the order the host lists them, as one
 * step of the undo line (Undo again brings the turn back). A file the host will not put back
 * stops it: nothing is put back, and the line says which file and why.
 */
export async function undoTurn(): Promise<void> {
  const state = useTrial.getState();
  if (state.busy || !turnUndoable(state)) return;
  set({ busy: true, problem: null });
  const files = state.changes.map((c) => c.path);
  try {
    const done = await call(commands.engineTrialDiscardFiles(files));
    if (done.step > 0)
      decide(
        "putBack",
        done.files.map((f) => f.path),
      );
    asked = null;
    set({ turn: null });
  } catch (e) {
    const why = message(e);
    const file = files.find((path) => why.includes(path)) ?? files.join(", ");
    refused(new Error(tx`Not undone: ${file}: ${why}`));
  }
  set({ busy: false });
  await refreshTrial();
  await refreshSteps();
}

/**
 * Steps of the stack that are one gesture of a person's (a map made in three writes), by
 * their numbers in the order they were made: undo and redo move the whole gesture. The host
 * never gives a number twice in one game's stack; the list is the open game's only.
 */
const gestures: number[][] = [];

/** The steps just made, by their numbers in order, are one gesture to undo and redo. */
export function groupSteps(numbers: readonly number[]): void {
  if (numbers.length < 2) return;
  // A step is in one gesture: the newest that names it.
  for (let i = gestures.length - 1; i >= 0; i--)
    if (gestures[i]!.some((n) => numbers.includes(n))) gestures.splice(i, 1);
  gestures.push([...numbers]);
}

/**
 * The numbers of the steps made since Undo reached `from` of them, oldest first: a gesture's.
 * By the host's list, not by arithmetic: a number given once is never given again, so the
 * numbers of a gesture made after an undo do not follow on from the one under it.
 */
export async function stepsSince(from: number): Promise<number[]> {
  const all = await call(commands.engineStepsList()).catch(() => []);
  const done = all.filter((one) => !one.undone);
  return done
    .filter((one) => one.fromTop < done.length - from)
    .map((one) => one.step)
    .sort((a, b) => a - b);
}

/** Whether the step just moved has a step of its gesture still to move the same way. */
function moreOfGesture(step: number, direction: "undo" | "redo"): boolean {
  const gesture = gestures.find((g) => g.includes(step));
  if (!gesture) return false;
  const at = gesture.indexOf(step);
  return direction === "undo" ? at > 0 : at < gesture.length - 1;
}

/**
 * Undoes the last step or does the last undone one again, whichever kind it was: a value
 * set by hand, a Keep, a Not this one. One stack, any number of steps; a gesture's steps
 * move together.
 */
export async function moveStep(direction: "undo" | "redo", sure = false): Promise<void> {
  let moved: number | null = null;
  const state = useTrial.getState();
  // The agent's turn, undecided, is the step on top: Undo takes it back whole.
  if (direction === "undo" && turnUndoable(state)) return undoTurn();
  if (state.busy || (direction === "undo" ? state.undo : state.redo) === 0) return;
  set({ busy: true, problem: null });
  try {
    // Neither undo nor redo walks from values into a decision about a change without saying
    // so: the first press says which decision it would undo or make again, the second does it.
    if (!sure) {
      const next = direction === "undo" ? await call(commands.engineSteps()) : await nextRedo();
      const decision = next && (next.kind === "kept" || next.kind === "putBack") ? next.kind : null;
      const said = state.asking?.number === next?.step && state.asking?.direction === direction;
      if (next && decision && !said) {
        stopAsking();
        const step = useStudio.getState().step;
        set({ asking: { number: next.step, kind: decision, files: next.files, step, direction }, busy: false });
        asks = setTimeout(stopAsking, ASKS_FOR_MS);
        return;
      }
    }
    stopAsking();
    const { project } = useStudio.getState();
    const folder = project ? projectFolder(project) : "";
    // A step the running game took as it runs is no change to load again from the file.
    const done = await writingScenes(
      () => call(direction === "undo" ? commands.engineTrialUndo() : commands.engineTrialRedo()),
      (done) => (done.live ? done.files.map((file) => `${folder}/${file}`) : []),
    );
    set({ undo: done.undo, redo: done.redo });
    moved = done.step;
    if (done.kind === "thing") {
      // The scene file is as it was on the other side; a game that did not take the step
      // as it runs loads the file again by itself.
      if (done.live) await refreshGame();
      const was = thingSteps.get(done.step);
      decide(direction === "undo" ? "thingBack" : "thingAgain", [...(was?.of ?? [""]), ...done.files], was?.kind);
    } else if (done.kind?.startsWith("file:")) {
      // The engine took the file back or added it again: the game loads its project file again,
      // in the scene it starts in when the one worked in was taken back.
      const { scene, project } = useStudio.getState();
      if (direction === "undo" && project && scene === done.files[0]) {
        const text = await call(commands.fsReadText(project)).catch(() => "");
        useStudio.setState({ scene: sceneFile(text) });
      }
      // A file taken back is gone from the folder: its tab in Code goes with it.
      if (direction === "undo" && project)
        for (const file of done.files) void editorService().closePath?.(`${folder}/${file}`);
      await resetGame();
      await refreshInfo();
      decide(direction === "undo" ? "fileBack" : "fileAgain", done.files, undefined, "added");
    } else if (done.kind === "renamed") {
      // The engine took a rename back or made it again, and loaded the game: the window follows
      // the files to their names now. One that moved and changed nothing says why. One the
      // engine would not move (a file written since) changed nothing: the step is passed all
      // the same, so the next press reaches the one under it, and only the why is said.
      if (done.problem) set({ problem: done.problem });
      if (done.problem && (done.moved ?? []).length === 0) {
        const short =
          direction === "undo" ? tx("Not undone: the rename stays") : tx("Not redone: the rename was not made again");
        sayUnmoved(short, done.problem);
      } else {
        // oxlint-disable-next-line no-await-in-loop -- listeners hear of the move one at a time, in the order they registered
        for (const listener of renameMoved) await listener(done.moved ?? [], !done.problem);
        for (const listener of filesMoved) listener(done.files, direction === "undo");
        decide(direction === "undo" ? "fileBack" : "fileAgain", done.files, undefined, "renamed");
      }
    } else if (done.kind === "files") {
      // Files the editor wrote are as they were on the other side: a project or scene file among
      // them is loaded again by the game. Numbers of the project file it took as it runs are not.
      if (done.live) await refreshGame();
      else if (done.files.some((file) => file.endsWith(".toml"))) {
        await resetGame();
        await refreshInfo();
      }
      for (const listener of filesMoved) listener(done.files, direction === "undo");
      // Named by what the files were written for, when whoever noted them said.
      decide(direction === "undo" ? "fileBack" : "fileAgain", done.files, undefined, done.what ?? "written");
    } else if (done.kind === "value") {
      const what = await valueStepMoved(done.step, direction);
      decide(direction === "undo" ? "valueBack" : "valueAgain", [what ?? done.files[0] ?? ""]);
    } else if (done.kind) {
      // The person has seen this change: it does not open by itself again.
      offered = true;
      const undone = direction === "undo";
      decide(done.kind === "kept" ? (undone ? "unkept" : "kept") : undone ? "broughtBack" : "putBack", done.files);
      await refreshTrial();
    }
  } catch (e) {
    refused(e);
  }
  set({ busy: false });
  if (moved !== null && moreOfGesture(moved, direction)) await moveStep(direction, true);
}

export function setDivide(at: number) {
  if (Number.isFinite(at)) set({ divide: Math.min(1, Math.max(0, at)) });
}

/** The kept game goes where the game on disk went; one request at a time, the newest last. */
async function follow() {
  if (following) {
    behind = true;
    return;
  }
  following = true;
  do {
    behind = false;
    try {
      // oxlint-disable-next-line no-await-in-loop -- follows the engine's frames one after another, each asked after the last arrived
      const frame = await call(commands.engineTrialFollow());
      // oxlint-disable-next-line no-await-in-loop -- follows the engine's frames one after another, each asked after the last arrived
      if (useTrial.getState().comparing) await showBefore(frame);
    } catch {
      break;
    }
  } while (behind && useTrial.getState().comparing);
  following = false;
}

export function installTrial(): () => void {
  let settle: ReturnType<typeof setTimeout> | null = null;
  const soon = () => {
    if (settle) clearTimeout(settle);
    settle = setTimeout(() => void refreshTrial(), SETTLE_MS);
  };
  const offEditor = onEditorEvent((e) => {
    if (e.type !== "docSaved" || useStudio.getState().phase !== "ready") return;
    savedAt.set(e.path.replace(/\\/g, "/"), Date.now());
    // A save of an undo or redo of the text decides nothing: a change on trial stays on trial.
    if (changedByUndo(e.path)) return soon();
    // What the person saves in the editor is theirs: kept as it is made.
    void ownEdit(e.path)
      .then(() => call(commands.engineTrialKeep([e.path])))
      .catch(() => null)
      .then(soon);
  });
  const offFiles = onIdeEvent("fsChanged", soon);
  // A test the person saved is kept as written: the list is asked for once it is.
  const offWritten = onWrittenForThePerson(() => void refreshTrial());
  onValueStep((scene) => {
    void refreshSteps();
    void ownEdit(scene);
  });
  onValueGesture(groupSteps);
  const offShown = onShown(() => {
    if (useTrial.getState().comparing) void follow();
  });
  // The agent's turn is over: what it changed is all there, so the list is asked for and shown.
  const offTurns = useAgentTurns.subscribe((turns, was) => {
    if (turns.ended !== was.ended && turns.working.size === 0) void refreshTrial().then(offer);
  });
  const offStop = usePause.subscribe((s, was) => {
    if (was.pause && !s.pause) soon();
  });
  const offGame = useStudio.subscribe((s, was) => {
    if (s.reloads !== was.reloads) {
      const known = new Set(was.reloads.map((r) => r.number));
      const now = Date.now();
      const mine = s.reloads
        .filter((r) => !known.has(r.number))
        .filter((r) =>
          [...savedAt].some(
            ([path, at]) => now - at < SAVE_TO_RELOAD_MS && (path === r.script || path.endsWith(`/${r.script}`)),
          ),
        )
        .map((r) => r.number);
      if (mine.length) set({ yours: [...useTrial.getState().yours, ...mine] });
    }
    if (s.phase === was.phase && s.project === was.project) return;
    if (s.phase === "ready") {
      // The game as it is found is asked for at once, not when the files are quiet: a change
      // made a moment after it opened is a change, not part of what was found.
      meeting = true;
      void refreshTrial();
      void refreshSteps();
    } else {
      resetTrial();
      resetTweaks();
    }
  });
  return () => {
    offEditor();
    offFiles();
    offWritten();
    offTurns();
    offShown();
    offGame();
    offStop();
    if (settle) clearTimeout(settle);
    resetTrial();
  };
}

export function resetTrial() {
  thingSteps.clear();
  gestures.length = 0;
  if (asks) clearTimeout(asks);
  asks = null;
  asked = null;
  meeting = false;
  clearBefore();
  if (opens) clearTimeout(opens);
  opens = null;
  offered = false;
  savedAt.clear();
  following = false;
  behind = false;
  set(empty);
}

/** What the person decided about the request sent at `sentMs`, the next one sent at `untilMs`. */
export function decisionFor(sentMs: number | null, untilMs: number | null): TrialDecision | undefined {
  if (sentMs === null) return undefined;
  // By the turn that made the change where that is known; a turn begins a moment after (or,
  // by another clock, before) its request is stamped. Else by when it was decided.
  const within = (d: TrialDecision) => {
    const when = d.asked === undefined ? d.at : d.asked + ASKED_SLACK_MS;
    return when >= sentMs && (untilMs === null || when < untilMs);
  };
  return useTrial.getState().decisions.findLast((d) => (d.kind === "kept" || d.kind === "putBack") && within(d));
}
