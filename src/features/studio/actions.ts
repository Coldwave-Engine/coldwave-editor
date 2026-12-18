/**
 * Everything the Studio can be told to do, each under a stable id. The controls on screen
 * run these and nothing else (`actionParity.test.ts`), so a button, a shortcut, the command
 * search and an agent all take the same way.
 */
import type { EngineValue } from "@/platform/ipc";
import { playWhenOpened } from "./playOpened";
import { discardChange, keepChange, moveStep, setDivide, toggleComparing, useTrial } from "./trial";
import { keepFile, putBackFile } from "./trialFiles";
import { executeAction, type Action } from "@/platform/actions";
import { editorService, notifications, toolWindowService } from "@/workbench/contributions";
import { tx } from "@/platform/i18n";
import { chooseEngine } from "@/platform/engineSettings";
import {
  composerAtHand,
  setStudioLayout,
  showDisplay,
  toggleColumn,
  toggleFocus,
  toggleStudioLayout,
  useStudioLayout,
} from "./layout";
import { AGENTS_WINDOW, PROJECT_CONTEXT, projectPath } from "./model";
import { sourceOfPicked } from "./source";
import { stopOf, stopTask } from "./stop";
import { toggleSaid, useSaid } from "./said";
import { pauseTask, showFrame, toggleValue, usePause, type Going } from "./pause";
import {
  capture,
  leaveStop,
  nextSpeed,
  play,
  refreshSelection,
  resetGame,
  openScene,
  selectEntity,
  setField,
  setOverlay,
  setSpeed,
  startGame,
  stepOnce,
  togglePlay,
  useStudio,
} from "./store";
import { shownTest, testFinding, testGame, testPlace } from "./gameTest";
import { seekRecorded, seekTo, stepBack } from "./scrub";
import { leaveExport } from "./exportLeave";
import { openingActions } from "./openAt";
import { runActions } from "./runActions";
import { setArrangement, toggleArrangement } from "./arrangement";
import { PROFILER_WINDOW, refreshCosts, setProfilerOpen, useStepCost } from "./stepCost";
import { spikeOf } from "./StepProfiler";
import { stopWatching, watchValue } from "./watch";
import { addWatch, removeWatch, usePauseWatches, whyWatch } from "./stopWatches";
import { showProblems, showProfiler, useDock } from "./dock";
import { assetActions } from "./assetActions";
import { acceptShown } from "./acceptStep";
import { clipActions } from "./clipActions";
import { aboutNow, tagPicked } from "./context";
import { linkField, pickAt, pickIn, showUnseen, usePick } from "./pick";
import { setHearing, useHearing } from "./sound";
import { closeWhy, useWhy, whyPixel, whyReplay, whyThing, whyValue } from "./why";
import { askPixel } from "./pixelAsk";
import { whyTask } from "./whyModel";
import { paintActions } from "./paintActions";
import { findAction } from "./findAction";
import { FLOWN_CONTEXT, flyOut, sharedTab, showInspector, showScene, useNarrow } from "./narrow";
import { actualSize, atWholeScale, framed, look, measured, useLens } from "./lens";
import { fitView, panView, zoomView } from "./wideView";
import { boxOnPicture, projectFolder } from "./model";
import { deletePicked, duplicatePicked } from "./things";
import { addPart, givePlacePart, removePart } from "./parts";
import { beginChange, changeTo, endChange, follow, useTool, type Hand } from "./handles";
import { depthActions } from "./depthActions";
import { useOwnEye } from "./ownEye";
import { is3D, isFlatOnly } from "./space";
import { beginPull, endPull, nudgeAlong, pickAxis, pullTo, useAxes } from "./move3d";
import { beginSize, endSize, nudgeSize, sizeTo } from "./size3d";
import { IN_LIST_CONTEXT } from "./listKeys";
import { beginSpin, endSpin, nudgeSpin, spinTo } from "./spin3d";
import { setAngle } from "./turnEdit";
import { errorText, fieldKind, fieldText, parseField, sameValue } from "./model";
import { keepKeysWithGame, keysMayLeaveGame } from "./focus";
import { forgetUnwritten, noteTweak, unwrittenTask, writeTweaks } from "./tweaks";
import { toggleGroup, toggleList, toggleShortcuts } from "./surface";
import { setSnap, showBodies, showCamera, showGrid, snapCell, useEye } from "./switches";
import { shipActions } from "./shipActions";
import { projectFileActions } from "./projectFileActions";
import { restActions } from "./restActions";
import { unrunActions } from "./unrunActions";

/** Action of the built-in Agents view that fills its composer with a prepared task. */
const AGENT_TASK_ACTION = "agents.newTaskWithContext";

/**
 * Hands words to the agent in a fresh task (false when the Agents view is not there to take them).
 * Words for the agent go to the one composer, with what they are about as tags that carry
 * the data: the error of a stopped game, else the picked thing and a paused game's moment.
 */
export function tellAgent(text: string): Promise<boolean> {
  return newConversationWith(text, aboutNow());
}

/** Words and their tags in a fresh conversation's composer (askAgent.ts, with none open). */
export const newConversationWith = (text: string, references: { providerId: string; id: string }[]) =>
  executeAction(AGENT_TASK_ACTION, { text, freshDraft: true, references }).catch(() => false);

/** The answer to "Why?" stands in the card beside the thing: asked from Code, the game comes forward. */
function answerInGame() {
  setStudioLayout("studio");
}

const composer = () => document.querySelector<HTMLElement>(`[data-toolwindow="${AGENTS_WINDOW}"] [role="textbox"]`);
/** What is written in the composer; the words it shows while empty are not. */
function written(box: HTMLElement | null): string {
  if (!box) return "";
  const copy = box.cloneNode(true) as HTMLElement;
  copy.querySelectorAll(".cm-placeholder").forEach((hint) => hint.remove());
  return copy.textContent ?? "";
}
/** What the composer held when words of a stop were last put there: the same still means nobody wrote. */
let putThere: string | null = null;

/** Puts the caret in the composer once the words handed to it are there, for the person to add to them. */
export function composerInHand(tries = 20) {
  keysMayLeaveGame();
  const box = composer();
  if (box && written(box)) {
    putThere = written(box);
    return box.focus();
  }
  if (tries > 0) setTimeout(() => composerInHand(tries - 1), 100);
}

/**
 * The stop goes to the composer for the person to send. Over the words of an earlier stop,
 * untouched, it takes their place; over anything the person wrote it does not.
 */
async function askAboutStop(text: string) {
  const there = written(composer());
  if (there && there !== putThere) {
    notifications().notify({ level: "info", title: tx("Send or clear what you wrote first.") });
    return composerInHand(0);
  }
  const placed = await executeAction(AGENT_TASK_ACTION, { text, freshDraft: !there, references: aboutNow() }).catch(
    () => false,
  );
  if (placed) composerInHand();
}

/** The line of the request last sent before `at`, when the conversation shows it. */
function requestAt(at: number): Element | undefined {
  return [...document.querySelectorAll<HTMLElement>(`[data-toolwindow="${AGENTS_WINDOW}"] [data-request]`)]
    .filter((line) => line.dataset.request !== "" && Number(line.dataset.request) <= at)
    .at(-1);
}

/**
 * Shows the request last sent before `at`; when it is one of the earlier requests folded
 * into one line, that line is opened first.
 */
async function showRequestAt(at: number) {
  const folded = [
    ...document.querySelectorAll<HTMLElement>(`[data-toolwindow="${AGENTS_WINDOW}"] [data-earlier-from]`),
  ].find((line) => {
    const from = Number(line.dataset.earlierFrom);
    const until = line.dataset.earlierUntil ? Number(line.dataset.earlierUntil) : Infinity;
    return line.dataset.earlierFrom !== "" && from <= at && at < until;
  });
  const fold = folded?.closest("details");
  if (fold && !fold.open) {
    fold.open = true;
    // Its requests are drawn once it is open.
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  }
  requestAt(at)?.scrollIntoView({ block: "center" });
}

/** A field of the picked thing as the running game has it now. */
function valueNow(component: string, field: string): EngineValue | null {
  const fields = useStudio.getState().values.find((c) => c.component === component)?.fields ?? [];
  return fields.find((f) => f.name === field)?.value ?? null;
}

/** Moves the picked thing by a step; the new place is kept like any value set by hand. */
async function nudge(dx: number, dy: number) {
  // In a 3D game a step across the picture is no step along x or y: it is one along the arrow
  // in hand, right and up the way the arrow points, and none with no arrow in hand.
  // With Turn in hand it is a turn about the ring in hand (a degree, fifteen with Shift); with
  // Size, a step of the scale along the handle in hand.
  if (is3D(useStudio.getState().components)) {
    const tool = useTool.getState().tool;
    return tool === "rotate" ? nudgeSpin(dx + dy) : tool === "scale" ? nudgeSize(dx + dy) : nudgeAlong(dx + dy);
  }
  // Several picked: all of them move, each from where it is.
  if (useStudio.getState().also.length) {
    const zoom = useStudio.getState().view?.zoom ?? 1;
    beginChange("move");
    changeTo({ kind: "move", dx: dx * zoom, dy: dy * zoom });
    return endChange(true);
  }
  const at = useStudio.getState().values.find((c) => c.component === "Transform")?.fields ?? [];
  for (const [field, by] of [
    ["x", dx],
    ["y", dy],
  ] as const) {
    const now = at.find((f) => f.name === field)?.value;
    if (by === 0 || (now?.kind !== "number" && now?.kind !== "int")) continue;
    const value = { kind: now.kind, value: (now.value ?? 0) + by } as EngineValue;
    // oxlint-disable-next-line no-await-in-loop -- the engine takes these writes one at a time, in order
    if (await setField("Transform", field, value)) noteTweak("Transform", field, value, now);
  }
}

/** The arrow keys over the game, y up as the engine counts it; with Shift, ten at a time. */
const NUDGES: [id: string, title: string, sentence: string, dx: number, dy: number][] = [
  ["studio.nudge.left", "Move the picked thing left", "Move the picked thing a pixel left", -1, 0],
  ["studio.nudge.right", "Move the picked thing right", "Move the picked thing a pixel right", 1, 0],
  ["studio.nudge.up", "Move the picked thing up", "Move the picked thing a pixel up", 0, 1],
  ["studio.nudge.down", "Move the picked thing down", "Move the picked thing a pixel down", 0, -1],
  ["studio.nudge.leftFar", "Move the picked thing left by ten", "Move the picked thing ten pixels left", -10, 0],
  ["studio.nudge.rightFar", "Move the picked thing right by ten", "Move the picked thing ten pixels right", 10, 0],
  ["studio.nudge.upFar", "Move the picked thing up by ten", "Move the picked thing ten pixels up", 0, 10],
  ["studio.nudge.downFar", "Move the picked thing down by ten", "Move the picked thing ten pixels down", 0, -10],
];

/** The handles on the picked thing: what each does, by the name every editor gives it. */
const TOOLS: [tool: Hand, title: string, sentence: string, description: string][] = [
  ["select", "Select", "Select", "A press picks a thing and a drag draws a band round several; nothing is moved."],
  [
    "move",
    "Move",
    "Move",
    "The picked thing is dragged to another place, or along one way by its arrows; with the eye's Snap to the tiles on, an edge near a tile's edge goes to it.",
  ],
  [
    "rotate",
    "Turn",
    "Turn",
    "A thing with a Rotation is turned by the knob on its ring; with the eye's Snap to the tiles on, by 15 degrees, by 1 with Shift held.",
  ],
  [
    "scale",
    "Size",
    "Size",
    "The picked thing's rectangle or sprite is sized by its corners, or one way by its sides; Shift keeps its shape.",
  ],
  [
    "measure",
    "Measure",
    "Measure",
    "A drag on the picture shows how far apart two points are in the game's pixels, across and up; Shift keeps it level or upright. Nothing is written.",
  ],
  [
    "why",
    "Why is this pixel like this?",
    "Why is this pixel like this?",
    "A press on the picture says what is drawn at that pixel, in front of what, who made it and who put it there; nothing is moved.",
  ],
  [
    "pan",
    "Pan",
    "Pan",
    "A drag on the picture moves the view to another part of the game; holding Space does the same with any tool.",
  ],
  [
    "orbit",
    "Orbit",
    "Orbit",
    "In a 3D game whose engine draws from an eye of the editor's: a drag on the picture goes round the picked thing, the game and its own camera untouched. Nothing with an engine that draws from the game's camera only.",
  ],
];

/** Context key: the pointer is over the game's surface, so plain keys are the game view's. */
export const OVER_GAME_CONTEXT = "studio.overGame";
/** Text is being typed somewhere: undo and redo are that text's. */
export const TYPING_CONTEXT = "studio.typing";
/** There is a step in the game to undo, to redo. */
export const CAN_UNDO_CONTEXT = "studio.canUndo";
export const CAN_REDO_CONTEXT = "studio.canRedo";
/** Context key: a thing of the game is picked. */
export const PICKED_CONTEXT = "studio.picked";
export const RUNNING_CONTEXT = "studio.running";
/** Context key: a tilemap is being painted, so the tools' letters are the painter's. */
export const PAINTING_CONTEXT = "studio.painting";
/** A script is stopped at a line: its moves have their keys. */
export const STOPPED_CONTEXT = "studio.stopped";

/** What a value's own menu does. */
const FIELD_ACTS: [act: "copy" | "paste" | "reset", title: string, description: string][] = [
  [
    "copy",
    "Copy value",
    "Copies one value of the picked thing, as its field writes it. Argument: { component, field }.",
  ],
  [
    "paste",
    "Paste value",
    "Sets one value of the picked thing from the clipboard, when what is there fits the field. Argument: { component, field }.",
  ],
  [
    "reset",
    "Reset value",
    "Sets one value of the picked thing back to what its component declares. Argument: { component, field }.",
  ],
];

/** When the keys that edit the picked thing are that thing's. */
const EDITING = `${OVER_GAME_CONTEXT} && ${PICKED_CONTEXT} && !${TYPING_CONTEXT} && !${PAINTING_CONTEXT}`;

const record = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;

function engineValue(value: unknown): EngineValue | null {
  const v = record(value);
  if (!v) return null;
  if (v.kind === "bool" && typeof v.value === "boolean") return { kind: "bool", value: v.value };
  if (v.kind === "int" && typeof v.value === "number") return { kind: "int", value: v.value };
  if (v.kind === "number" && (typeof v.value === "number" || v.value === null))
    return { kind: "number", value: v.value };
  if (v.kind === "text" && typeof v.value === "string") return { kind: "text", value: v.value };
  return null;
}

/**
 * A Studio action, with the sentence Find anything shows for it: what the action does, in the
 * words a person reads ("Play or pause the game"), the frame's own where the frame lists the
 * action. The title stays the registry's (menus, the keymap list, the command search).
 */
export interface StudioAction extends Action {
  /** `false`: Find anything does not offer it (a layout the doors ruling took out, one action shown twice). */
  sentence?: string | false;
}

/** `detect` looks at the open folder again. */

export function studioActions(detect: () => void | Promise<void>): StudioAction[] {
  return [
    {
      id: "studio.layout.studio",
      title: "Studio layout",
      sentence: "Game: the picture in the centre",
      category: "View",
      when: PROJECT_CONTEXT,
      keywords: ["scene", "display", "inspector"],
      // From the Export view too: Game is the way back to the game (exportLeave.ts).
      run: () => {
        setStudioLayout("studio");
        leaveExport();
      },
    },
    {
      id: "studio.layout.code",
      title: "Code layout",
      sentence: "Code: the text in the centre, the game beside it",
      category: "View",
      when: PROJECT_CONTEXT,
      run: () => setStudioLayout("code"),
    },
    {
      id: "studio.layout.toggle",
      title: "Switch between Studio and Code layout",
      sentence: "Switch between Game and Code",
      category: "View",
      when: PROJECT_CONTEXT,
      run: toggleStudioLayout,
    },
    {
      id: "studio.layout.focus",
      // ⌥⌘C: in a game it wins over the same key of a preset's own (Extract Constant, Copy Path).
      keyWhen: PROJECT_CONTEXT,
      title: "Conversation only",
      sentence: false,
      category: "View",
      when: PROJECT_CONTEXT,
      keywords: ["focus", "chat", "zen"],
      run: toggleFocus,
    },
    {
      id: "studio.showDisplay",
      title: "Show the game",
      sentence: "Show the game",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => showDisplay(),
    },
    {
      id: "studio.showScene",
      title: "Show scene",
      sentence: "Show the scene",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => showScene(),
    },
    {
      id: "studio.showInspector",
      title: "Show inspector",
      sentence: "Show the inspector",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => showInspector(),
    },
    {
      // No `when`: the start screen says it before the game it made is open.
      id: "studio.game.playWhenOpened",
      title: "Play the game once it is opened",
      description: "Plays the game in a folder as soon as it is opened and runs. Argument: the folder.",
      category: "Game",
      hidden: true,
      run: ({ arg }) => {
        if (typeof arg === "string") playWhenOpened(arg);
      },
    },
    {
      id: "studio.game.playPause",
      keyWhen: OVER_GAME_CONTEXT,
      title: "Play or pause the game",
      sentence: "Play or pause the game",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => togglePlay(),
    },
    {
      id: "studio.game.step",
      keyWhen: OVER_GAME_CONTEXT,
      title: "Step the game",
      sentence: "Step the game once",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => stepOnce(),
    },
    {
      id: "studio.trial.compare",
      title: "Show the game before and after the change",
      sentence: "Compare before and after",
      description:
        "Shows the game as it was last kept beside the game on disk, both replaying the same input. Run again to stop.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => toggleComparing(),
    },
    {
      id: "studio.trial.keep",
      title: "Keep the change",
      sentence: "Keep the changes on trial",
      description: "The files on disk become the game later changes are tried against.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => keepChange(),
    },
    {
      id: "studio.trial.keepFile",
      title: "Keep one file of the change",
      sentence: false,
      description:
        "Keeps the file `path` (relative to the game's folder) of the change on trial: it becomes the game, and the rest stays on trial. One step that Undo takes back.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: ({ arg }) => {
        const path = (arg as { path?: string } | undefined)?.path;
        return path ? keepFile(path) : undefined;
      },
    },
    {
      id: "studio.trial.putBackFile",
      title: "Not this one: put one file of the change back",
      sentence: false,
      description:
        "Puts the file `path` (relative to the game's folder) of the change on trial back as it was kept; the rest stays on trial. One step that Undo takes back.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: ({ arg }) => {
        const path = (arg as { path?: string } | undefined)?.path;
        return path ? putBackFile(path) : undefined;
      },
    },
    {
      id: "studio.trial.discard",
      title: "Not this change: put the kept game back",
      sentence: "Put back the changes on trial",
      description:
        "The files that differ from the kept game are written back as they were, and added ones are removed.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => discardChange(),
    },
    {
      id: "studio.game.draw",
      title: "Draw the game's picture again",
      sentence: "Draw the game's picture again",
      description: "Asks the paused game for its picture as it stands.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => capture(),
    },
    {
      id: "studio.tweaks.ask",
      title: "Ask the agent to keep the values set by hand",
      sentence: "Ask the agent to keep the values set by hand",
      description:
        "Hands the agent the values set in the running game on things a script makes, to be written into the script.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async () => {
        const task = unwrittenTask();
        if (task && (await tellAgent(task))) forgetUnwritten();
      },
    },
    {
      id: "studio.step.undo",
      title: "Undo the last step in the game",
      sentence: "Undo",
      description:
        "Undoes the last step, whichever it was: a value set by hand goes back, a thing taken out or copied is as before, a kept change is on trial again, a change put back is on disk again. When the step is a Keep or a Not this one it is first said on the rail and undone when asked again, unless the argument `sure` is true.",
      category: "Game",
      when: RUNNING_CONTEXT,
      keyWhen: `!${TYPING_CONTEXT} && ${CAN_UNDO_CONTEXT}`,
      // `sure`: from a button that names the decision it takes back; the key asks first.
      run: ({ arg }) => moveStep("undo", (arg as { sure?: boolean } | undefined)?.sure === true),
    },
    {
      id: "studio.step.redo",
      title: "Redo the last undone step in the game",
      sentence: "Redo",
      description:
        "Does again the step last undone: the value, the Keep or the Not this one. When the step is a Keep or a Not this one it is first said on the rail and done when asked again, unless the argument `sure` is true.",
      category: "Game",
      when: RUNNING_CONTEXT,
      keyWhen: `!${TYPING_CONTEXT} && ${CAN_REDO_CONTEXT}`,
      run: ({ arg }) => moveStep("redo", (arg as { sure?: boolean } | undefined)?.sure === true),
    },
    {
      id: "studio.trial.divide",
      title: "Move the divider between before and after",
      description: "Argument: where the divider stands across the picture, from 0 (all after) to 1 (all before).",
      category: "Game",
      hidden: true,
      when: RUNNING_CONTEXT,
      run: ({ arg }) => setDivide(Number(arg)),
    },
    {
      id: "studio.game.stepBack",
      keyWhen: OVER_GAME_CONTEXT,
      title: "Step the game back",
      sentence: "Step the game back once",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => stepBack(),
    },
    {
      id: "studio.game.seek",
      title: "Go to a moment of the game",
      description: "Replays the game from its start up to a step; what came after is gone. Argument: the step.",
      category: "Game",
      hidden: true,
      when: RUNNING_CONTEXT,
      run: ({ arg }) => (typeof arg === "number" ? seekTo(arg) : undefined),
    },
    {
      id: "studio.game.speed",
      title: "Change the game's speed",
      sentence: "Change the game's speed",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => nextSpeed(),
    },
    {
      id: "studio.game.setSpeed",
      title: "Set the game's speed",
      description: "Argument: how many times real time, such as 0.5 or 2.",
      category: "Game",
      hidden: true,
      when: RUNNING_CONTEXT,
      run: ({ arg }) => (typeof arg === "number" ? setSpeed(arg) : undefined),
    },
    {
      id: "studio.game.reset",
      title: "Reset the game",
      sentence: "Start the game over",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => resetGame(),
    },
    {
      id: "studio.game.start",
      title: "Start the game",
      sentence: "Start the game",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => startGame(),
    },
    {
      id: "studio.game.detect",
      title: "Look for a game in this folder again",
      sentence: "Look for a game in this folder again",
      category: "Game",
      run: () => detect(),
    },
    {
      // The answer is the setting from then on, and the game is tried with it at once.
      id: "studio.engine.choose",
      title: "Choose the engine…",
      sentence: "Choose the engine",
      category: "Game",
      run: async () => {
        if (await chooseEngine()) await detect();
      },
    },
    {
      id: "studio.clearSelection",
      // A pane slid out from the rail is what Escape puts away first; the pick stays.
      keyWhen: `${OVER_GAME_CONTEXT} && ${PICKED_CONTEXT} && !${PAINTING_CONTEXT} && !${FLOWN_CONTEXT}`,
      title: "Clear the scene selection",
      sentence: "Pick nothing",
      category: "Game",
      when: RUNNING_CONTEXT,
      // A pull at an arrow of a 3D thing is dropped first, and a field waiting for a press let go;
      // the thing stays picked.
      run: () =>
        useAxes.getState().pulling
          ? endPull(false)
              .then(() => endSpin(false))
              .then(() => endSize(false))
          : usePick.getState().link
            ? linkField()
            : selectEntity(null),
    },
    ...NUDGES.map(([id, title, sentence, dx, dy]) => ({
      id,
      keyWhen: `${OVER_GAME_CONTEXT} && ${PICKED_CONTEXT} && !${PAINTING_CONTEXT} && !${TYPING_CONTEXT} && !${IN_LIST_CONTEXT}`,
      title,
      sentence,
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => nudge(dx, dy),
    })),
    {
      id: "studio.thing.delete",
      keyWhen: `${OVER_GAME_CONTEXT} && ${PICKED_CONTEXT} && !${PAINTING_CONTEXT} && !${TYPING_CONTEXT}`,
      title: "Delete",
      sentence: "Delete the picked thing",
      description:
        "Removes the picked thing from the scene file it is written in and loads the scene again. One step: undo brings it back.",
      category: "Game",
      when: `${RUNNING_CONTEXT} && ${PICKED_CONTEXT}`,
      run: () => deletePicked(),
    },
    {
      id: "studio.thing.duplicate",
      keyWhen: `${OVER_GAME_CONTEXT} && ${PICKED_CONTEXT} && !${PAINTING_CONTEXT} && !${TYPING_CONTEXT}`,
      title: "Duplicate",
      sentence: "Duplicate the picked thing",
      description:
        "Writes a copy of the picked thing after it in its scene file, a little to the side, and loads the scene again. One step: undo takes it out.",
      category: "Game",
      when: `${RUNNING_CONTEXT} && ${PICKED_CONTEXT}`,
      run: () => duplicatePicked(),
    },
    {
      id: "studio.part.add",
      title: "Add a part",
      description:
        "Gives the picked thing a part it lacks, with every field at its default: one line in the scene file where the thing is written, and the running game has it at once (the thing is made again there under its name, so its id is a new one). What the engine refuses is said in its words, and then nothing is written. One step: undo takes the part off. Argument: the part's name as the game lists it, or { component }.",
      category: "Game",
      when: `${RUNNING_CONTEXT} && ${PICKED_CONTEXT}`,
      hidden: true,
      run: async ({ arg }) => {
        const component = typeof arg === "string" ? arg : record(arg)?.component;
        if (typeof component === "string") await addPart(component);
      },
    },
    {
      id: "studio.part.remove",
      title: "Remove a part",
      description:
        "Takes a part off the picked thing: its line goes from the scene file where the thing is written, and the running game has the thing without it at once (made again there under its name, so its id is a new one). What the engine refuses is said in its words, and then nothing is written. One step: undo puts the part back with what it held. Argument: the part's name, or { component }.",
      category: "Game",
      when: `${RUNNING_CONTEXT} && ${PICKED_CONTEXT}`,
      hidden: true,
      run: async ({ arg }) => {
        const component = typeof arg === "string" ? arg : record(arg)?.component;
        if (typeof component === "string") await removePart(component);
      },
    },
    {
      id: "studio.view.frame",
      keyWhen: `${OVER_GAME_CONTEXT} && ${PICKED_CONTEXT} && !${PAINTING_CONTEXT} && !${TYPING_CONTEXT}`,
      title: "Frame",
      sentence: "Frame the selection",
      description: "Brings the picked thing to the middle of the game view, as close as leaves it half the view.",
      category: "Game",
      when: `${RUNNING_CONTEXT} && ${PICKED_CONTEXT}`,
      run: () => {
        const { selection, boxes, picture } = useStudio.getState();
        const m = measured();
        const box = boxes.find((b) => b.id === selection);
        if (!m || !box || !picture) return;
        look(atWholeScale(framed(boxOnPicture(box, picture), m.fitted, m.stage), m.fitted, m.frameWidth), m);
      },
    },
    {
      id: "studio.view.fit",
      keyWhen: `${OVER_GAME_CONTEXT} && !${TYPING_CONTEXT}`,
      title: "Zoom to fit",
      sentence: "Fit the whole picture",
      description: "The game view shows the camera's whole picture again, fitted.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: fitView,
    },
    {
      id: "studio.view.actual",
      keyWhen: `${OVER_GAME_CONTEXT} && !${TYPING_CONTEXT}`,
      title: "Actual size",
      sentence: "Zoom to 100%",
      description: "One pixel of the game on one pixel of the screen.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => {
        const m = measured();
        if (m) look(actualSize(useLens.getState(), m.fitted, m.frameWidth), m);
      },
    },
    {
      id: "studio.view.zoom",
      title: "Zoom",
      description:
        "Arguments: `factor` (above 1 is closer), and `x`, `y`: the point that stays put, in pixels from the middle of the game view.",
      category: "Game",
      hidden: true,
      when: RUNNING_CONTEXT,
      run: ({ arg }) => {
        const a = arg as { factor?: number; x?: number; y?: number } | undefined;
        if (typeof a?.factor === "number" && a.factor > 0) zoomView(a.factor, a.x ?? 0, a.y ?? 0);
      },
    },
    {
      id: "studio.view.pan",
      title: "Pan",
      description:
        "Arguments: `dx`, `dy` in pixels. Closer than the whole picture it moves the picture; fitted and paused, it moves the part of the world shown, past the camera.",
      category: "Game",
      hidden: true,
      when: RUNNING_CONTEXT,
      run: ({ arg }) => {
        const a = arg as { dx?: number; dy?: number } | undefined;
        panView(a?.dx ?? 0, a?.dy ?? 0);
      },
    },
    {
      id: "studio.thing.openSource",
      title: "Open where the picked thing is written",
      sentence: "Open where the picked thing is written",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: async () => {
        const source = await sourceOfPicked();
        if (!source) return;
        setStudioLayout("code");
        await editorService().openFile(source.file, { focus: true, selection: { line: source.line, col: 0 } });
      },
    },
    {
      id: "studio.things.toggle",
      title: "Show or hide the things in the game",
      sentence: "Show or hide the things of the game",
      category: "Game",
      when: RUNNING_CONTEXT,
      keywords: ["scene", "entities", "list"],
      run: () => toggleList(),
    },
    {
      id: "studio.shortcuts",
      keyWhen: `${OVER_GAME_CONTEXT} && !${TYPING_CONTEXT}`,
      title: "Show the keys",
      sentence: "Show the keys",
      description: "Shows every action of the game view by name with its keys, or hides them again.",
      category: "Game",
      when: PROJECT_CONTEXT,
      keywords: ["keys", "keyboard", "keymap", "help"],
      run: () => toggleShortcuts(),
    },
    {
      id: "studio.things.expand",
      title: "Open or close a group of things",
      description: "Argument: the group's key, as the list of things names it.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        if (typeof arg === "string") toggleGroup(arg);
      },
    },
    {
      id: "studio.game.test",
      title: "Test the game",
      sentence: "Test the game",
      description:
        "Plays every run the game records and says whether the game still comes to what each records: it passes, or how many fail, the first step that differs, the value that differs there and the line of the script that wrote it.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => testGame(),
    },
    {
      id: "studio.test.accept",
      title: "Accept what the game comes to now",
      sentence: "Accept what the game comes to now",
      description:
        "Writes what the game comes to now in the run on screen (the game's own, or the test pressed in the Tests panel) into that run's project file, and keeps its pictures that changed: the test holds the game to them from then on. Every other run is as it was.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => acceptShown(),
    },
    ...openingActions(),
    {
      id: "studio.test.goToStep",
      title: "Go to the step the test fails at",
      sentence: "Go to the step the test fails at",
      description:
        "Puts the running game at the step of the recorded run where the last failing test first differs, with the thing whose value differs picked and Why? open on that value. What was played before is gone. Argument: the step, where the engine named a stretch rather than one step (its start).",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: async ({ arg }) => {
        const result = shownTest();
        // Only the run the editor plays can be gone to; another recording is another game here.
        // Argument: the step, where the engine named a stretch rather than one step (its start).
        const step = typeof arg === "number" ? arg : (result?.step ?? result?.stretch?.from);
        if (!result?.own || typeof step !== "number") return;
        await seekRecorded(step);
        // The thing whose value differs at a named step is picked there, with Why? open on that value.
        const found = typeof result.step === "number" && testFinding(result.line);
        const thing = found && useStudio.getState().entities.find((e) => e.name === found.thing);
        if (!found || !thing) return;
        selectEntity(thing.id);
        await whyValue(found.component, found.field);
      },
    },
    {
      id: "studio.test.openLine",
      title: "Open the line the failing test names",
      sentence: "Open the line the failing test names",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async () => {
        const place = testPlace();
        if (!place) return;
        // The code is read beside the classic panels; the game keeps its tab there.
        setStudioLayout("code");
        await editorService().openFile(place.file, {
          focus: true,
          selection: place.line === null ? undefined : { line: place.line, col: 0 },
        });
      },
    },
    {
      id: "studio.profiler.show",
      title: "Show the profiler",
      sentence: "Open the Profiler",
      description:
        "Opens the Profiler in the dock: where the time of the step on the rail went, stage by stage and script by script, as the engine measured it, and the run's worst steps.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        showProfiler();
        setProfilerOpen(true);
      },
    },
    {
      id: "studio.profiler.showStep",
      title: "Show where a step's time went",
      description:
        "Puts the game at a step and opens the Profiler on it: its stages, each script's part and the picture drawn of it, as the engine measured them. Argument: the step.",
      category: "Game",
      hidden: true,
      when: PROJECT_CONTEXT,
      run: async ({ arg }) => {
        if (typeof arg !== "number") return;
        showProfiler();
        setProfilerOpen(true);
        if (arg !== useStudio.getState().step) await seekTo(arg);
        else await refreshCosts();
      },
    },
    {
      id: "studio.watch.value",
      title: "Watch a value on the timeline",
      sentence: "Watch a value on the timeline",
      description:
        "Gives a field of a thing its own row on the timeline: its value over the run the project records, as the engine plays it again aside. Without an argument, the value Why? answers about. Argument: { entity, component, field }.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: async ({ arg }) => {
        const asked = arg as { entity?: unknown; component?: unknown; field?: unknown } | undefined;
        const why = useWhy.getState();
        const target =
          asked &&
          typeof asked.entity === "string" &&
          typeof asked.component === "string" &&
          typeof asked.field === "string"
            ? { entity: asked.entity, component: asked.component, field: asked.field }
            : why.ask?.kind === "value" && why.field
              ? { entity: why.ask.entity, ...why.field }
              : null;
        if (!target) return;
        // A thing with a name is followed by it, so one made again under it is still watched.
        const named = useStudio.getState().entities.find((e) => e.id === target.entity)?.name ?? null;
        await watchValue({ ...target, entity: named ?? target.entity, name: named ?? target.entity });
      },
    },
    {
      id: "studio.watch.stop",
      title: "Stop watching the value",
      sentence: "Stop watching the value",
      description: "Takes the watched value's row off the timeline.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => stopWatching(),
    },
    ...(
      [
        [
          "things",
          "Show the things",
          "Slide out the things",
          "Slides the things of the game out over the picture from the rail of a narrow window.",
        ],
        [
          "layers",
          "Show the layers",
          "Slide out the layers",
          "Slides the layers out over the picture from the rail of a narrow window.",
        ],
        [
          "assets",
          "Show the assets and tiles",
          "Slide out the assets and tiles",
          "Slides the game's assets out over the picture from the rail of a narrow window.",
        ],
      ] as const
    ).map(([view, title, sentence, description]) => ({
      id: `studio.rail.${view}`,
      title,
      sentence,
      description,
      category: "Game",
      when: PROJECT_CONTEXT,
      // Only a window narrow enough to have the rail has these.
      enabled: () => useNarrow.getState().rail,
      run: () => flyOut(view),
    })),
    {
      id: "studio.shared.inspector",
      title: "Show the inspector in the shared pane",
      sentence: "Show the inspector in the shared pane",
      description:
        "In a window under 1040 wide, where the inspector and the conversation share one pane: shows the inspector.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => sharedTab("inspector"),
    },
    {
      id: "studio.shared.conversation",
      title: "Show the conversation in the shared pane",
      sentence: "Show the conversation in the shared pane",
      description:
        "In a window under 1040 wide, where the inspector and the conversation share one pane: shows the conversation.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => sharedTab("conv"),
    },
    {
      id: "studio.rail.close",
      title: "Put away the slid pane",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: () => flyOut(null),
    },
    ...assetActions(),
    ...clipActions(),
    findAction(),
    {
      id: "studio.profiler.close",
      title: "Close the profiler",
      sentence: "Close the Profiler",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        setProfilerOpen(false);
        useDock.setState({ panel: null });
        toolWindowService().hide(PROFILER_WINDOW);
      },
    },
    {
      id: "studio.profiler.ask",
      title: "Ask about the slowest part of this step",
      sentence: "Ask about the slowest part of this step",
      description:
        "Puts what the Profiler answered of a slow step in the message to the agent, as a question: where its time went, in the engine's numbers.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async () => {
        const shown = useStepCost.getState().shown;
        const spike = shown?.spans ? spikeOf(shown) : null;
        if (!shown || !spike) return;
        const { name, line, took, of, total } = spike;
        if (
          await tellAgent(
            `At step ${shown.step}, ${name} at ${line} takes ${took} ms, in ${of}, of the step's ${total} ms. Why?`,
          )
        )
          composerInHand();
      },
    },
    {
      id: "studio.dock.close",
      title: "Close the dock's panel",
      sentence: "Close the dock's panel",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        if (useDock.getState().panel === "profiler") setProfilerOpen(false);
        useDock.setState({ panel: null });
      },
    },
    {
      id: "studio.pace.show",
      title: "Show where a picture's time goes",
      sentence: "Show where a picture's time goes",
      description:
        "Opens over the timeline how many pictures a second reach this window while the game plays, and where each one's time goes on its way, counted here.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        setStudioLayout("studio");
        useDock.setState({ panel: "pace" });
      },
    },
    {
      id: "studio.tests.show",
      title: "Show the game's tests",
      sentence: "Open the tests",
      description:
        "Opens the Tests panel over the timeline: every recorded run of the game, and whether it replays the same.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        setStudioLayout("studio");
        useDock.setState({ panel: "tests" });
      },
    },
    {
      id: "studio.profiler.openLine",
      title: "Open a line the profiler names",
      description:
        "Opens a line of one of the game's scripts beside the game. Argument: \"file:line\", the file relative to the game's folder.",
      category: "Game",
      hidden: true,
      when: PROJECT_CONTEXT,
      run: async ({ arg }) => {
        const { project } = useStudio.getState();
        const at = typeof arg === "string" ? /^(.*):(\d+)$/.exec(arg) : null;
        if (!at || !project) return;
        setStudioLayout("code");
        await editorService().openFile(`${projectFolder(project)}/${at[1]}`, {
          focus: true,
          selection: { line: Number(at[2]) - 1, col: 0 },
        });
      },
    },
    {
      id: "studio.profiler.openScript",
      title: "Open a script the profiler names",
      description:
        "Opens one of the game's scripts beside the game. Argument: its file, relative to the game's folder.",
      category: "Game",
      hidden: true,
      when: PROJECT_CONTEXT,
      run: async ({ arg }) => {
        const { project } = useStudio.getState();
        if (typeof arg !== "string" || !project) return;
        setStudioLayout("code");
        await editorService().openFile(`${projectFolder(project)}/${arg}`, { focus: true });
      },
    },
    {
      id: "studio.showProblems",
      title: "Show the game's problems",
      sentence: "Show the game's problems",
      description:
        "Lists what the engine finds wrong with the game, each with its file and line: in the Game layout over the timeline's lanes, in the Code layout in the Problems window.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => showProblems(),
    },
    {
      id: "studio.problems.close",
      title: "Close the problems",
      sentence: "Close the problems",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        if (useDock.getState().panel === "problems") useDock.setState({ panel: null });
      },
    },
    {
      id: "studio.problems.open",
      title: "Open a problem's line",
      description:
        "Opens the file a problem of the game is in, at its line, beside the game. Argument: { file, line }, the line counted from 0.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const at = record(arg);
        if (typeof at?.file !== "string") return;
        const line = typeof at.line === "number" ? at.line : 0;
        setStudioLayout("code");
        await editorService().openFile(at.file, { focus: true, selection: { line, col: 0 } });
      },
    },
    {
      id: "studio.scene.open",
      title: "Open a scene",
      description:
        "Opens another scene of the game at its start, paused: what is changed from then on is written to that scene's file. Not a step to undo; the scene before is opened the same way. Argument: the file name of one of the scenes the project lists, or { name }.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const name = typeof arg === "string" ? arg : record(arg)?.name;
        // Values still waiting go to the scene they were set in.
        if (typeof name === "string") {
          await writeTweaks();
          await openScene(name);
        }
      },
    },
    {
      id: "studio.layout.debug",
      title: "Debug layout",
      sentence: false,
      description:
        "Arranges the game window for a script held at a line: the game above, the stop below. Pressed again, the window as at rest.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        if (useStudioLayout.getState().layout !== "studio") setStudioLayout("studio");
        toggleArrangement("debug");
      },
    },
    {
      id: "studio.arrangement.game",
      title: "Game layout at rest",
      sentence: false,
      description: "The game window as at rest, after the Debug layout.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => setArrangement("game"),
    },
    {
      id: "studio.stop.pick",
      title: "Select the thing the game stopped for",
      sentence: "Pick the thing the game stopped for",
      description: "Picks the thing a script was running for when it failed, when the engine names one.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        const { entities } = useStudio.getState();
        const named = stopOf(useStudio.getState())?.entity;
        const thing = named ? entities.find((e) => e.id === named || e.name === named) : null;
        if (thing) selectEntity(thing.id);
      },
    },
    {
      id: "studio.component.open",
      title: "Show a component in Code",
      description: "Opens the line that declares a component of the game. Argument: { component }.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const name = record(arg)?.component;
        const declared = useStudio.getState().components.find((c) => c.name === name)?.declared;
        if (!declared) return;
        setStudioLayout("code");
        await editorService().openFile(declared.file, { focus: true, selection: { line: declared.line, col: 0 } });
      },
    },
    {
      id: "studio.stop.open",
      title: "Open the line the game stops at",
      sentence: "Open the line the game stops at",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async () => {
        const stop = stopOf(useStudio.getState());
        if (!stop?.file) return;
        // The code is read beside the classic panels; the game keeps its tab there.
        setStudioLayout("code");
        await editorService().openFile(stop.file, {
          focus: true,
          selection: stop.line === null ? undefined : { line: stop.line, col: 0 },
        });
      },
    },
    ...(["continue", "over", "into", "out"] as const).map((how: Going) => ({
      id: `studio.pause.${how}`,
      title: { continue: "Go on", over: "Next line", into: "Into the call", out: "Out to the caller" }[how],
      sentence: {
        continue: "Let the stopped script go on",
        over: "Run the stopped script to its next line",
        into: "Step into the call",
        out: "Run out to the caller",
      }[how],
      description: {
        continue: "Lets the stopped script go on: the game's step finishes, and a game that was playing plays on.",
        over: "Runs the stopped script to its next line, without stopping inside a function it calls.",
        into: "Runs the stopped script to its next line, inside the function it calls when it calls one.",
        out: "Runs the stopped script until the function it is in gives back.",
      }[how],
      category: "Game",
      when: STOPPED_CONTEXT,
      // Before the editor's own debugger, which has the same keys and nothing to move here.
      keyWhen: STOPPED_CONTEXT,
      run: () => leaveStop(how),
    })),
    {
      id: "studio.said.open",
      title: "Open the line that printed what the game said",
      sentence: "Open the line that printed what the game said",
      description: "Argument: the number of the line said. Without one, the last.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: async ({ arg }) => {
        const lines = useSaid.getState().lines;
        const said = arg === undefined ? lines.at(-1) : lines.find((line) => line.number === Number(arg));
        if (!said?.file || said.line === null) return;
        setStudioLayout("code");
        await editorService().openFile(said.file, { focus: true, selection: { line: said.line - 1, col: 0 } });
      },
    },
    {
      id: "studio.said.list",
      title: "Show what the game said",
      sentence: "Show what the game said",
      description: "Opens the list of what the game's scripts printed and its warnings, or shuts it.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => toggleSaid(),
    },
    {
      id: "studio.pause.ask",
      title: "Ask the agent about the stopped script",
      sentence: "Ask about this stop",
      description:
        "Puts the stop into the message being written to the agent: where, the error if there is one, the functions and the values shown. Nothing is sent.",
      category: "Game",
      when: STOPPED_CONTEXT,
      run: async () => {
        const pause = usePause.getState().pause;
        if (pause) await askAboutStop(pauseTask(pause));
      },
    },
    {
      id: "studio.pause.frame",
      title: "Show a function the stopped script is in",
      sentence: "Show a function the stopped script is in",
      description: "Argument: which function, 0 for the innermost. Shows its values and opens its line.",
      category: "Game",
      when: STOPPED_CONTEXT,
      run: async ({ arg }) => {
        const frame = usePause.getState().pause?.frames[Number(arg)];
        if (!frame) return;
        await showFrame(Number(arg));
        setStudioLayout("code");
        await editorService().openFile(frame.file, { focus: true, selection: { line: frame.line - 1, col: 0 } });
      },
    },
    {
      id: "studio.pause.watch",
      title: "Watch a value at the stop",
      description:
        "Keeps a text of Luau as a watch: the engine runs it where the stopped script stands, in the function whose values are shown, at this stop and every one after; it sees that function's values and the script API, and may change the game as a script can. Argument: the text.",
      category: "Game",
      hidden: true,
      when: PROJECT_CONTEXT,
      run: ({ arg }) => (typeof arg === "string" ? addWatch(arg) : undefined),
    },
    {
      id: "studio.pause.unwatch",
      title: "Remove watch",
      sentence: "Stop watching a value of the stop",
      description: "Lets a watch of the stop go. Argument: its text; without one, the last watch.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: ({ arg }) => {
        const texts = usePauseWatches.getState().texts;
        const text = typeof arg === "string" ? arg : texts.at(-1);
        if (text) removeWatch(text);
      },
    },
    {
      id: "studio.pause.why",
      title: "Why is a watched value this?",
      description:
        'For a watch that reads one field of a thing (get(hero, "Transform", "x")): picks the thing and asks Why? of that field. Argument: the watch\'s text.',
      category: "Game",
      hidden: true,
      when: PROJECT_CONTEXT,
      run: async ({ arg }) => {
        if (typeof arg === "string") await whyWatch(arg);
      },
    },
    {
      id: "studio.pause.open",
      title: "Open a table among the stopped script's values",
      sentence: "Open a table among the stopped script's values",
      description: "Argument: the table's number. Opens it, or shuts it when it is open.",
      category: "Game",
      when: STOPPED_CONTEXT,
      run: ({ arg }) => toggleValue(Number(arg)),
    },
    {
      id: "studio.stop.retry",
      title: "Try the game again",
      sentence: "Try the game again",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async () => {
        const state = useStudio.getState();
        if (state.phase === "stopped") await startGame();
        else if (state.phase === "ready") await play();
      },
    },
    {
      id: "studio.stop.askAgent",
      title: "Ask the agent to fix what stopped the game",
      sentence: "Ask the agent to fix what stopped the game",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async () => {
        const stop = stopOf(useStudio.getState());
        if (stop) await tellAgent(stopTask(stop));
      },
    },
    {
      id: "studio.context.tag",
      title: "Talk about what is picked",
      sentence: "Talk about what is picked",
      description:
        "Adds the picked thing, and the moment of a paused game, to the message being written to the agent as tags that carry their data.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: async () => {
        await tagPicked();
      },
    },
    {
      id: "studio.trial.show",
      title: "Show the change on trial in the conversation",
      sentence: "Show the changes on trial in the conversation",
      description:
        "Shows the conversation beside the game, where the change on trial waits with Keep and Not this one.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        keepKeysWithGame();
        toolWindowService().show(AGENTS_WINDOW);
        composerAtHand();
      },
    },
    {
      id: "studio.trial.showRequest",
      title: "Show the request behind a kept or rejected change",
      description:
        "Shows the conversation at the request whose change was decided at the given time. Argument: the time of the decision in milliseconds.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        keepKeysWithGame();
        toolWindowService().show(AGENTS_WINDOW);
        if (typeof arg === "number") void showRequestAt(arg);
      },
    },
    {
      id: "studio.conversation.toggle",
      keyWhen: OVER_GAME_CONTEXT,
      title: "Show or hide the side column",
      sentence: "Show or hide the side column",
      description:
        "Shows or hides the column at the right: the picked thing over the conversation, or among the files the game over it.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        keepKeysWithGame();
        toggleColumn();
        composerAtHand();
      },
    },
    {
      id: "studio.say",
      title: "Say what should change in the game",
      description: "Hands the words to the agent, with the picked thing named. Argument: the words.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        if (typeof arg === "string" && arg.trim()) await tellAgent(arg.trim());
      },
    },
    {
      id: "studio.selectEntity",
      title: "Select an entity",
      description: "Selects an entity of the running game. Argument: the entity's id, as the Scene lists it.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        if (typeof arg === "string") selectEntity(arg);
      },
    },
    {
      id: "studio.pickAt",
      title: "Select the entity at a point",
      description: "Selects the entity drawn on top at a point of the frame. Argument: { x, y } in frame units, y up.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const at = record(arg);
        if (typeof at?.x === "number" && typeof at.y === "number") await pickAt(at.x, at.y, at.add === true);
      },
    },
    {
      id: "studio.pickIn",
      title: "Select the entities in a rectangle",
      description:
        "Selects every entity whose box touches a rectangle of the frame. Argument: { x0, y0, x1, y1 } in frame units, y up; `add: true` keeps what is picked.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const r = record(arg);
        if ([r?.x0, r?.y0, r?.x1, r?.y1].every((n) => typeof n === "number")) {
          await pickIn(r!.x0 as number, r!.y0 as number, r!.x1 as number, r!.y1 as number, r!.add === true);
        }
      },
    },
    ...TOOLS.map(([tool, title, sentence, description]) => ({
      id: `studio.tool.${tool}`,
      keyWhen: EDITING,
      title,
      sentence,
      description,
      category: "Game",
      when: RUNNING_CONTEXT,
      toggled: () => useTool.getState().tool === tool,
      // A tool of 2D pictures only is none in a 3D game (the strip says why on it).
      run: () => {
        const solid = is3D(useStudio.getState().components);
        // Orbit is a tool only where the engine draws from an eye other than the game's camera.
        if (tool === "orbit" && !(solid && useOwnEye.getState().has)) return;
        if (!(isFlatOnly(tool) && solid)) useTool.setState({ tool });
      },
    })),
    {
      id: "studio.why.value",
      title: "Why is a value what it is?",
      description:
        "Says who wrote a value of the picked thing last: the line of the script or scene file, the moment it began, how often, and what it was before; and who made the thing. The game is played again to where it stands the first time, so everything since its start is known. Argument: { component, field }.",
      category: "Game",
      when: `${RUNNING_CONTEXT} && ${PICKED_CONTEXT}`,
      hidden: true,
      run: async ({ arg }) => {
        const at = record(arg);
        if (typeof at?.component !== "string" || typeof at.field !== "string") return;
        answerInGame();
        await whyValue(at.component, at.field);
      },
    },
    {
      id: "studio.why.here",
      title: "Why is the thing drawn here where it is?",
      description:
        "What the Why? tool does with a press on the picture: picks the thing drawn on top at that point and says who put it where it stands (its place), or, for a thing with no place, what is drawn at that pixel. Argument: { x, y } in frame units, y up.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const at = record(arg);
        if (typeof at?.x !== "number" || typeof at.y !== "number") return;
        await pickAt(at.x, at.y);
        answerInGame();
        if (is3D(useStudio.getState().components)) return askPixel(at.x, at.y); // depth frame 4: the card at the pixel
        await refreshSelection(); // the thing's values as they are: the answer is of the thing just picked
        if (useStudio.getState().values.some((c) => c.component === "Transform")) await whyValue("Transform", "x");
        else await askPixel(at.x, at.y);
      },
    },
    {
      id: "studio.why.thing",
      title: "Why is the picked thing here?",
      sentence: "Why is the picked thing here?",
      description: "Says who made the picked thing: the line of the scene file or of the script, and the moment.",
      category: "Game",
      when: `${RUNNING_CONTEXT} && ${PICKED_CONTEXT}`,
      run: () => {
        answerInGame();
        return whyThing();
      },
    },
    {
      id: "studio.why.pixel",
      title: "Why is this drawn here?",
      description:
        "Says what is drawn at a point of the frame, in front of what, who made it and who put it there; it is picked. Argument: { x, y } in frame units, y up.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const at = record(arg);
        if (typeof at?.x !== "number" || typeof at.y !== "number") return;
        answerInGame();
        await whyPixel(at.x, at.y);
      },
    },
    {
      id: "studio.why.open",
      title: "Open a line that wrote a value",
      description:
        "Opens a line of a file of the game in Code. Argument: { file, line }, the file as the game names it, the line counted from 1.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const at = record(arg);
        const project = useStudio.getState().project;
        const path = project && typeof at?.file === "string" ? projectPath(project, at.file) : null;
        if (!path || typeof at?.line !== "number") return;
        setStudioLayout("code");
        await editorService().openFile(path, {
          focus: true,
          selection: { line: Math.max(0, at.line - 1), col: 0 },
        });
      },
    },
    {
      id: "studio.why.ask",
      title: "Ask about why",
      sentence: "Ask the agent about why",
      description:
        "Puts the answer to Why? into the message being written to the agent: the value, who wrote it last and before, the functions that called, who made the thing. Nothing is sent.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: async () => {
        const why = useWhy.getState();
        const entity = why.ask?.entity;
        const label = useStudio.getState().entities.find((e) => e.id === entity)?.name ?? entity;
        if (!why.ask || !label || why.busy === "replaying") return;
        const field = why.field && `${why.field.component}.${why.field.field}`;
        const value = why.value?.value;
        const task = whyTask({
          label,
          what: field && value ? `${field} is ${String(value.value)}` : field,
          writer: why.value?.writer ?? null,
          history: why.value?.history ?? [],
          made: why.made,
          step: why.step,
          since: why.since,
          whole: why.whole,
        });
        await askAboutStop(task);
      },
    },
    {
      id: "studio.why.replay",
      title: "Replay the game to know every write",
      sentence: "Replay the game to know every write",
      description:
        "Plays the game again to where it stands so that Why? knows every write since its start. Values set by hand that are in no scene file are undone by it; asking Why? alone never does this.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => whyReplay(),
    },
    {
      id: "studio.why.close",
      title: "Show the values again",
      sentence: "Show the values again",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => closeWhy(),
    },
    ...paintActions(),
    {
      id: "studio.thing.grab",
      keyWhen: EDITING,
      title: "Grab",
      sentence: "Grab the picked things",
      description:
        "The picked things follow the pointer with no button held. A click or Enter keeps the move, Escape drops it.",
      category: "Game",
      when: `${RUNNING_CONTEXT} && ${PICKED_CONTEXT}`,
      run: () => follow("move"),
    },
    {
      id: "studio.thing.resize",
      keyWhen: EDITING,
      title: "Resize",
      sentence: "Resize the picked things",
      description:
        "The picked things grow and shrink as the pointer moves away from and toward them, with no button held. A click or Enter keeps the size, Escape drops it.",
      category: "Game",
      when: `${RUNNING_CONTEXT} && ${PICKED_CONTEXT}`,
      run: () => follow("scale"),
    },
    {
      id: "studio.change.begin",
      title: "Begin changing the picked things",
      description:
        "Argument: { tool: move | scale | rotate }. Follow with studio.change.to and end with studio.change.end.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const tool = record(arg)?.tool;
        if (tool === "move" || tool === "scale" || tool === "rotate") beginChange(tool);
      },
    },
    {
      id: "studio.change.to",
      title: "Change the picked things this far",
      description:
        "Argument: { kind: move, dx, dy } in frame units, y up; { kind: scale, fx, fy } as factors; { kind: rotate, degrees }. With the eye's Snap to the tiles on, a move's edge within 3 of a tile's edge goes to it and a turn goes by 15 degrees; `fine: true` turns by 1.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const a = record(arg);
        const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
        if (a?.kind === "move") changeTo({ kind: "move", dx: n(a.dx), dy: n(a.dy) });
        else if (a?.kind === "scale") changeTo({ kind: "scale", fx: n(a.fx) || 1, fy: n(a.fy) || 1 });
        else if (a?.kind === "rotate") changeTo({ kind: "rotate", degrees: n(a.degrees) }, a.fine === true);
      },
    },
    {
      id: "studio.change.end",
      title: "End changing the picked things",
      description: "Argument: { keep }. Kept, each changed field is written to the scene and is a step to undo.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: ({ arg }) => endChange(record(arg)?.keep !== false),
    },
    {
      id: "studio.axis.begin",
      title: "Begin moving the picked thing along an axis",
      description:
        "In a 3D game: begins a pull at one of the picked thing's three arrows. Argument: { axis: x | y | z }. Follow with studio.axis.to and end with studio.axis.end. Nothing for several picked things, a playing game or a 2D game.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const axis = record(arg)?.axis;
        if (["x", "y", "z", "xy", "xz", "yz", "view"].includes(axis as string))
          beginPull(axis as Parameters<typeof beginPull>[0]);
      },
    },
    {
      id: "studio.axis.to",
      title: "Move the picked thing this far along the axis",
      description:
        "Argument: { by }, in the world's units along the axis from where the pull began. The place is written to the running game as a Position typed in the Inspector is (for a thing under another, as the numbers of its own that put it there), and the engine's answer is what is shown.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const by = record(arg)?.by;
        if (typeof by === "number") pullTo(by);
        else if (Array.isArray(by) && by.length === 3 && by.every((n) => typeof n === "number"))
          pullTo(by as [number, number, number]);
      },
    },
    {
      id: "studio.axis.end",
      title: "End moving the picked thing along the axis",
      description:
        "Argument: { keep }. Kept, the new place is written where the thing is written and is one step to undo; dropped, the thing is put back where it was.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: ({ arg }) => endPull(record(arg)?.keep !== false),
    },
    {
      id: "studio.ring.begin",
      title: "Begin turning the picked thing about an axis",
      description:
        "In a 3D game: begins a pull round one of the picked thing's three rings. Argument: { axis: x | y | z }. Follow with studio.ring.to and end with studio.ring.end. Nothing for several picked things, a playing game or a 2D game.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const axis = record(arg)?.axis;
        if (axis === "x" || axis === "y" || axis === "z") beginSpin(axis);
      },
    },
    {
      id: "studio.ring.to",
      title: "Turn the picked thing this far about the axis",
      description:
        "Argument: { degrees }, about the world's axis from the turn the thing had when the pull began, a right hand's way. The turn is written to the running game as the engine's four numbers, as an angle typed in the Inspector is.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const degrees = record(arg)?.degrees;
        if (typeof degrees === "number") spinTo(degrees);
      },
    },
    {
      id: "studio.ring.end",
      title: "End turning the picked thing about the axis",
      description:
        "Argument: { keep }. Kept, the new turn is written where the thing is written and is one step to undo; dropped, the thing is turned back as it was.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: ({ arg }) => endSpin(record(arg)?.keep !== false),
    },
    ...depthActions(),
    {
      id: "studio.size.begin",
      title: "Begin sizing the picked thing along an axis",
      description:
        "In a 3D game: begins a pull at one of the picked thing's three handles, or at its middle. Argument: { axis: x | y | z | all }. Follow with studio.size.to and end with studio.size.end. Nothing for several picked things, a playing game or a 2D game.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const axis = record(arg)?.axis;
        if (axis === "x" || axis === "y" || axis === "z" || axis === "all") beginSize(axis);
      },
    },
    {
      id: "studio.size.to",
      title: "Size the picked thing by this much along the axis",
      description:
        "Argument: { factor }, times the scale the thing had along that axis of its own when the pull began; for the middle, all three. The scale is written to the running game as a Scale typed in the Inspector is, never below a hundredth.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const factor = record(arg)?.factor;
        if (typeof factor === "number") sizeTo(factor);
      },
    },
    {
      id: "studio.size.end",
      title: "End sizing the picked thing along the axis",
      description:
        "Argument: { keep }. Kept, the new scale is written where the thing is written and is one step to undo; dropped, the thing has the scale it had.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: ({ arg }) => endSize(record(arg)?.keep !== false),
    },
    {
      id: "studio.axis.pick",
      title: "Take an arrow, a ring or a handle of the picked thing in hand",
      description:
        "In a 3D game: with Move the arrow keys then step the picked thing along that axis of the world, a tenth of a unit, or one with Shift; with Turn they turn it about that axis, a degree, or fifteen with Shift; with Size they step its scale along that axis of its own, a tenth, or one with Shift. X, Y and Z over the paused game; the same letter again lets go. Argument: { axis: x | y | z }.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const axis = record(arg)?.axis;
        if (axis === "x" || axis === "y" || axis === "z") pickAxis(axis);
      },
    },
    {
      id: "studio.view.grid",
      title: "Grid",
      sentence: false,
      description:
        "Draws the game's tiles over the picture as a faint line every tile (its tile map's cell), or takes them away again. A game with no tile map has no grid.",
      category: "Game",
      when: RUNNING_CONTEXT,
      toggled: () => useEye.getState().grid,
      run: () => showGrid(!useEye.getState().grid),
    },
    {
      id: "studio.view.snap",
      title: "Snap to the tiles",
      sentence: false,
      description:
        "While it is on, a thing moved by hand whose edge comes within 3 of a tile's edge goes to it, and a turn goes by 15 degrees (Shift: by 1). On at first; a game with no tile map has no tiles to snap to.",
      category: "Game",
      when: RUNNING_CONTEXT,
      toggled: () => useEye.getState().snap && snapCell() !== null,
      run: () => setSnap(!useEye.getState().snap),
    },
    {
      id: "studio.view.bodies",
      title: "Bodies and zones",
      sentence: false,
      description:
        "Outlines over the picture the shapes the engine collides, dashes and names the zones it watches (its sensors) and dots each joint, as the engine reads them after every step; in a 3D game, rings each car's wheels and marks each joint's two points and its line; or takes them away again.",
      category: "Game",
      when: RUNNING_CONTEXT,
      toggled: () => useEye.getState().bodies,
      run: () => showBodies(!useEye.getState().bodies),
    },
    {
      id: "studio.view.camera",
      title: "The camera's frame",
      sentence: false,
      description:
        "Outlines over the picture what the player sees, the game camera's view, and dims the world the picture shows past it; or takes the frame away. On at first.",
      category: "Game",
      when: RUNNING_CONTEXT,
      toggled: () => useEye.getState().camera,
      run: () => showCamera(!useEye.getState().camera),
    },
    {
      id: "studio.view.unseen",
      title: "Unseen",
      sentence: "Show or hide the unseen things",
      description:
        "Outlines in the picture the things that draw nothing (a trigger, a spawn point, a wholly transparent shade), or hides the outlines again. While they are shown a press reaches them, after everything that is drawn there.",
      category: "Game",
      when: RUNNING_CONTEXT,
      toggled: () => usePick.getState().unseen,
      run: () => showUnseen(!usePick.getState().unseen),
    },
    {
      id: "studio.sound.toggle",
      title: "Hear the game",
      sentence: "Hear the game",
      description:
        "Plays what the game asks to hear while it plays, from its own sound files, or keeps it quiet. A preview: it is heard a moment after the game asks, with no limit on sounds at once; the engine's own window mixes it exactly.",
      category: "Game",
      when: RUNNING_CONTEXT,
      toggled: () => useHearing.getState().on,
      run: () => setHearing(!useHearing.getState().on),
    },
    {
      id: "studio.view.physics",
      title: "Physics",
      sentence: "Draw the paused game's physics",
      description:
        "Draws the paused game with every collider, joint and contact over it, or plainly again. A playing game is always drawn plainly.",
      category: "Game",
      when: RUNNING_CONTEXT,
      toggled: () => useStudio.getState().overlay,
      run: async () => {
        try {
          await setOverlay(!useStudio.getState().overlay);
          useTrial.setState({ problem: null });
        } catch (e) {
          useTrial.setState({ problem: errorText(e) });
        }
      },
    },
    ...FIELD_ACTS.map(([act, title, description]): Action => ({
      id: `studio.field.${act}`,
      title,
      description,
      category: "Game",
      when: `${RUNNING_CONTEXT} && ${PICKED_CONTEXT}`,
      hidden: true,
      run: async ({ arg }) => {
        const at = record(arg);
        if (typeof at?.component !== "string" || typeof at.field !== "string") return;
        const [component, field] = [at.component, at.field];
        const now = valueNow(component, field);
        const schema = useStudio
          .getState()
          .components.find((c) => c.name === component)
          ?.fields.find((f) => f.name === field);
        if (!now) return;
        const ty =
          schema?.ty ??
          (now.kind === "bool" ? "bool" : now.kind === "int" ? "i32" : now.kind === "number" ? "f32" : "str");
        let next: EngineValue | null = null;
        if (act === "copy") {
          await navigator.clipboard.writeText(fieldText(now, fieldKind(ty, schema?.role, component, field)));
          return;
        }
        if (act === "paste") {
          const text = await navigator.clipboard.readText().catch(() => "");
          const number = now.kind === "int" || now.kind === "number" ? now.value : null;
          const parsed = parseField(ty, text.trim(), schema?.role, number);
          // What does not fit the field is not pasted: the field says why when typed, not here.
          next = parsed.ok ? parsed.value : null;
        } else next = schema?.default ?? null;
        if (!next || sameValue(next, now)) return;
        if (await setField(component, field, next)) noteTweak(component, field, next, now);
      },
    })),
    {
      id: "studio.field.link",
      title: "Fill a field by pressing a thing",
      description:
        "A field of the picked thing that names another thing waits for a press on the game's picture: the name of the thing pressed is written into it, live and in the scene file. Argument: { component, field }; the same field again, or no argument, stops the waiting.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const at = record(arg);
        linkField(
          typeof at?.component === "string" ? at.component : undefined,
          typeof at?.field === "string" ? at.field : undefined,
        );
      },
    },
    {
      id: "studio.setField",
      title: "Set a field of the selected entity",
      description:
        "Writes one field of the selected entity. Argument: { component, field, value: { kind: bool | int | number | text, value } }; `now: true` writes it to the scene at once instead of a moment later.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const edit = record(arg);
        const value = engineValue(edit?.value);
        if (typeof edit?.component === "string" && typeof edit.field === "string" && value) {
          await givePlacePart(edit.component);
          // What a person sets while the game runs is kept: it goes back to where the thing is written.
          const before = valueNow(edit.component, edit.field);
          if (await setField(edit.component, edit.field, value)) noteTweak(edit.component, edit.field, value, before);
        }
        // Cmd/Ctrl+Enter in a field: what is waiting is written now, this value or an earlier one.
        if (edit?.now === true) await writeTweaks();
      },
    },
    {
      id: "studio.setTurn",
      title: "Turn the selected entity of a 3D game",
      description:
        "Sets one angle of the selected entity's turn in a 3D game, in degrees, leaving the other two: x pitches, y yaws, z rolls, as a scene file's `turn` writes them. The engine keeps a turn as four numbers (Transform qx, qy, qz, qw): they are worked out from the three angles and written together, and undone together. Argument: { axis: x | y | z, degrees }.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const edit = record(arg);
        const axis = edit?.axis;
        if ((axis === "x" || axis === "y" || axis === "z") && typeof edit?.degrees === "number")
          await setAngle(axis, edit.degrees);
      },
    },
    ...shipActions(),
    ...projectFileActions(),
    ...restActions(),
    ...unrunActions(detect),
    ...runActions(RUNNING_CONTEXT, PROJECT_CONTEXT),
  ];
}
