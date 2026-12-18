/**
 * The game session of the open project: whether the folder is a Coldwave project, the
 * served game's entities, schemas, picture and clock, and the one shared selection.
 * Every engine failure is kept with the engine's own text.
 */
import { Channel } from "@tauri-apps/api/core";
import { create } from "zustand";
import {
  call,
  commands,
  isTauri,
  type EngineComponent,
  type EngineComponentValues,
  type EngineEntity,
  type EngineFrame,
  type EngineInfo,
  type EngineProfile,
  type EngineProblem,
  type EngineReload,
  type EnginePointer,
  type EngineSound,
  type EngineValue,
} from "@/platform/ipc";
import { currentEngineSettings } from "@/platform/engineSettings";
import { readPlayed, type Played } from "@/platform/enginePlayed";
import { kept, sharedBoxes, sharedValues } from "./sharedValues";
import {
  changedInputs,
  inputValues,
  keyLines,
  resolveKeys,
  type InputValue,
  type KeyBinding,
  type KeyLine,
} from "./keyboard";
import { sendInputChanges } from "./input";
import { pickKept } from "./pickKept";
import { keysGoing, offerFrame, resetFeed } from "./frames";
import { forgetPause, go, playsOn, readPause, stoppedWhilePlaying, usePause, type Going } from "./pause";
import { cameraView, errorText, goneWithItsScene, sceneFile, snapUnit, type EntityBox, type View } from "./model";
import { boxesOfThings } from "./boxes";
import { drawersOf } from "./drawers";
import { onlyRead } from "./onlyRead";
import { warmUp } from "./warm";
import { forgetThingCosts, keptAlso, listSoon, loadHints, readList, refreshEntities, seePlaces } from "./thingsRead";

/** The game's things as they are read while it plays (`thingsRead.ts`). */
export { refreshEntities };

/** The size of the game's picture. The pixels themselves go to the canvas (`frames.ts`). */
export interface Picture {
  width: number;
  height: number;
}

export type SessionPhase = "none" | "stopped" | "starting" | "ready";

export interface StudioState {
  /** `none`: the open folder is not a Coldwave project (or there is no backend). */
  phase: SessionPhase;
  /** The project file (`game.toml`). */
  project: string | null;
  /** The scene file the project names, relative to its folder. */
  scene: string | null;
  info: EngineInfo | null;
  entities: EngineEntity[];
  /** The component names of each entity that has no name, by id: what the Scene calls it by. */
  hints: Record<string, string[]>;
  components: EngineComponent[];
  selection: string | null;
  /** The other picked things, beside `selection`: what is done to the picked thing is done to all. */
  also: string[];
  /** Where the picked things are drawn on the frame, as the engine says: their outlines. */
  boxes: EntityBox[];
  /** What places and sizes snap to: the project's `[physics] unit`, else 1. */
  unit: number;
  /** The paused game is drawn with its physics over it: colliders, joints, contacts. */
  overlay: boolean;
  /** Components of the selected entity. */
  values: EngineComponentValues[];
  picture: Picture | null;
  /** Time the engine took over the picture last counted (every one while paused, one a second while playing). */
  frameMs: number | null;
  /** The game's camera as last read; null when the game has none (world and frame are one). */
  view: View | null;
  step: number;
  playing: boolean;
  /** How fast the game plays by the clock: 1 is real time. */
  speed: number;
  /** Going to an earlier moment: the game is being replayed up to it. */
  seeking: boolean;
  /** Pictures a second arriving while the game plays; null until a second of them has been counted. */
  fps: number | null;
  /** The selected entity's values are being read again while the game plays. */
  live: boolean;
  /** The game's first picture was asked for and has not come: the engine is making it. */
  drawing: boolean;
  /** The started game's things were asked for and have not come. */
  reading: boolean;
  /** The game's key map, in keyboard codes; null until the engine gave one (see `keysProblem`). */
  keys: KeyBinding[] | null;
  /** The same map as a person reads it: which keys each action has, by the project's names. */
  keyLines: KeyLine[];
  /** The two actions the pointer's place goes to, when the game has them. */
  pointer: EnginePointer | null;
  /** Why there is no key map: the engine's refusal. */
  keysProblem: string | null;
  /** The keyboard goes to the game. */
  keyboard: boolean;
  profile: EngineProfile | null;
  reloads: EngineReload[];
  /**
   * The game moved to another engine that came to another game by `step`, so it started from
   * the beginning there: said in the dock line for four seconds. `at` tells one move from the next.
   */
  moved: { step: number; at: number } | null;
  /** What the game asked to be heard, oldest first; nothing here plays it. */
  sounds: EngineSound[];
  /** Why the game is not running or stopped playing. */
  problem: string | null;
  /** When that happened: the tool is missing, the game would not start, or it failed at a step. */
  problemAt: "tool" | "start" | "step" | null;
  /** The engine in use: its file, where it was found and what it says its version is. */
  engine: { frost: string; from: string | null; version: string | null } | null;
  /** Where the engine says a step failed, as fields; null when it named no place. */
  refusal: EngineProblem | null;
  /** What the last check of the files found (`problems.ts` keeps it current). */
  check: EngineProblem[];
  /** What draws each thing, by the parts the engine lists it with (`drawers.ts`). */
  drawers: Record<string, string[]>;
  /** The picture of each nameless sprite: its file, and `#x,y,w,h` when it is cut out of a sheet. */
  images: Record<string, string>;
  /** Where each nameless entity stood when first seen, rounded: "412, 96". */
  places: Record<string, string>;
  /** The things with a Camera, named or not, as the engine lists them. */
  cameras: string[];
  /** The engine's refusal of the last field edit, by `Component.field`. */
  refused: { field: string; message: string } | null;
}

const empty = (): StudioState => ({
  phase: "none",
  project: null,
  scene: null,
  info: null,
  entities: [],
  drawing: false,
  reading: false,
  hints: {},
  drawers: {},
  cameras: [],
  components: [],
  selection: null,
  also: [],
  boxes: [],
  unit: 1,
  overlay: false,
  values: [],
  picture: null,
  frameMs: null,
  view: null,
  step: 0,
  playing: false,
  speed: 1,
  seeking: false,
  fps: null,
  live: false,
  keys: null,
  keyLines: [],
  pointer: null,
  keysProblem: null,
  keyboard: false,
  profile: null,
  reloads: [],
  moved: null,
  sounds: [],
  problem: null,
  problemAt: null,
  engine: null,
  refusal: null,
  check: [],
  images: {},
  places: {},
  refused: null,
});

export const useStudio = create<StudioState>(empty);

/** Bumped when the project changes: replies for an earlier project are dropped. */
let generation = 0;
/** The Display can be seen; a playing game draws only then. */
let displayShown = true;
/** Start of the second being counted for `fps`, and the pictures since. */
let fpsFrom = 0;
let fpsFrames = 0;

const set = (patch: Partial<StudioState>) => useStudio.setState(patch);
const frostPath = () => currentEngineSettings().frostPath || null;

/** A command the running game refused; the engine is asked where, in case it named a place. */
function fail(e: unknown) {
  const mine = generation;
  // Not a failure: a script is held at a line, and the game waits for it to go on.
  if (errorText(e).includes("E0441")) {
    void readPause();
    return;
  }
  set({ problem: errorText(e), problemAt: "step", refusal: null });
  void call(commands.engineRefusal())
    .then((refusal) => {
      if (mine === generation && useStudio.getState().problem !== null) set({ refusal });
    })
    .catch(() => {});
}

/** Nothing is wrong any more. */
const fine = { problem: null, problemAt: null, refusal: null } as const;

/** The files were checked: what was found (`problems.ts`). A new list each time: Fusion's stores read an answer by it. */
export function setCheck(check: EngineProblem[]) {
  set({ check });
}

/**
 * A picture goes to the canvas. The store hears of it only when that changes what a
 * component shows: always for a paused game's picture, and for a playing game's when the
 * size changes; the step and timings of a playing game are written once a second.
 */
function showFrame(frame: EngineFrame, playing = false, png: Uint8Array<ArrayBuffer> | null = null) {
  offerFrame(frame, png);
  const { picture } = useStudio.getState();
  const sized = picture?.width === frame.width && picture.height === frame.height;
  if (playing) {
    if (!sized) set({ picture: { width: frame.width, height: frame.height } });
    return;
  }
  set({
    ...(sized ? {} : { picture: { width: frame.width, height: frame.height } }),
    frameMs: frame.ms ?? 0,
    step: frame.step,
  });
}

/**
 * Looks at the open folder: a Coldwave project gets its session (started when the
 * setting says so); any other folder leaves the store empty.
 */
export async function detectProject(root: string | null, found?: () => void): Promise<boolean> {
  const mine = ++generation;
  forgetKeys();
  forgetThingCosts();
  soundsRefused = false;
  resetFeed();
  useStudio.setState(empty(), true);
  if (!root || !isTauri()) return false;
  let status;
  try {
    status = await call(commands.engineStatus(frostPath()));
  } catch {
    return false;
  }
  if (mine !== generation || !status.project) return false;
  set({
    phase: "stopped",
    project: status.project,
    problem: status.frostProblem,
    problemAt: status.frostProblem ? "tool" : null,
    engine: status.frost
      ? { frost: status.frost, from: status.frostFrom ?? null, version: status.frostVersion ?? null }
      : null,
  });
  // A game is here: the window is put up now, while it starts.
  found?.();
  void call(commands.fsReadText(status.project))
    .then(
      (text) =>
        mine === generation &&
        set({ scene: useStudio.getState().info?.scene ?? sceneFile(text), unit: snapUnit(text) }),
    )
    .catch(() => {});
  if (status.running) {
    set({ phase: "ready", playing: status.playing });
    // A game found running (the page loaded again) may be drawn with its physics over it: it is drawn plainly.
    try {
      await call(commands.engineOverlay(false));
    } catch {
      // An engine that cannot draw it was never asked to.
    }
    try {
      const info = await call(commands.engineInfo());
      // A game found in a scene chosen earlier is still worked on in that scene's file.
      if (mine === generation) set({ info, step: info.step, ...(info.scene ? { scene: info.scene } : null) });
    } catch (e) {
      if (mine === generation) fail(e);
    }
    if (mine === generation) await refreshGame();
  } else if (currentEngineSettings().startOnOpen && !status.frostProblem && !onlyRead()) {
    await startGame();
  }
  return mine === generation;
}

export async function startGame(): Promise<void> {
  const mine = generation;
  if (useStudio.getState().phase === "none") return;
  forgetKeys();
  soundsRefused = false;
  // A game started again is drawn plainly: the engine it is has not been asked for an overlay.
  set({
    phase: "starting",
    ...fine,
    keys: null,
    keyLines: [],
    keysProblem: null,
    keyboard: false,
    sounds: [],
    overlay: false,
    drawing: false,
    reading: false,
  });
  try {
    const info = await call(commands.engineStart(frostPath()));
    if (mine !== generation) return;
    forgetPause();
    set({ phase: "ready", info, step: info.step, playing: false, reading: true });
    // Whether this engine has a debugger, which the game was started under.
    void readPause();
    await refreshGame();
  } catch (e) {
    if (mine === generation) set({ phase: "stopped", problem: errorText(e), problemAt: "start", refusal: null });
  }
}

/**
 * Another engine was chosen in Settings: the game moves to it at once. The new engine is
 * played the input the game was given, to the step it stood at; when its world there is the
 * one the old engine had, the session goes on, else it starts from the beginning. The engine
 * named in the dock is then the one running. A game that is not running starts on it.
 * Returns whether the session went on, or null when there was none to move.
 */
/** How long the dock line says the game moved to another engine (its own "just happened" time). */
const MOVED_MS = 4000;

export async function switchEngine(): Promise<{ same: boolean; step: number } | null> {
  const mine = generation;
  const state = useStudio.getState();
  if (state.phase === "none") return null;
  const engine = async () => {
    const status = await call(commands.engineStatus(frostPath())).catch(() => null);
    if (mine === generation && status)
      set({
        engine: status.frost
          ? { frost: status.frost, from: status.frostFrom ?? null, version: status.frostVersion ?? null }
          : null,
      });
  };
  if (state.phase !== "ready") {
    await engine();
    await startGame();
    return null;
  }
  try {
    if (state.playing) {
      await call(commands.enginePause());
      if (mine === generation) set(notPlaying);
    }
    const switched = await call(commands.engineSwitch(frostPath()));
    if (mine !== generation) return null;
    forgetPause();
    set({ info: switched.info, step: switched.info.step, ...fine, refused: null });
    await engine();
    await refreshGame();
    if (!switched.same && mine === generation) {
      const moved = { step: switched.step, at: Date.now() };
      set({ moved });
      // Said for as long as the dock line says what just happened, then the engine's line again.
      setTimeout(() => {
        if (useStudio.getState().moved === moved) set({ moved: null });
      }, MOVED_MS);
    }
    return { same: switched.same, step: switched.step };
  } catch (e) {
    if (mine === generation) set({ phase: "stopped", problem: errorText(e), problemAt: "start", refusal: null });
    return null;
  }
}

/** The picked thing in the game's things as just read (pickKept.ts). */
const pickedIn = (entities: EngineEntity[]) =>
  pickKept(useStudio.getState().selection, useStudio.getState().entities, entities);

/** Things, parts, the picked thing, reloads and, unless `pictured` (a seek's answer showed it), the picture. */
export async function refreshGame(pictured = false): Promise<void> {
  const mine = generation;
  if (useStudio.getState().phase !== "ready") return;
  const listed = listSoon();
  try {
    // The picture first: the engine answers one command at a time, and the game is seen
    // before its lists are read, however long they are.
    if (!pictured && !useStudio.getState().playing) await capture();
    if (mine !== generation) return;
    const [entities, components, reloads, info] = await Promise.all([
      readList().finally(listed),
      call(commands.engineComponents()),
      call(commands.engineReloads()),
      // The scene the game is in now: a script's scene.load moves it on with no word to the editor.
      call(commands.engineInfo()).catch(() => null),
    ]);
    const drawers = await drawersOf(entities);
    if (mine !== generation) return;
    const kept = pickedIn(entities);
    const also = keptAlso(useStudio.getState().also, kept, entities);
    set({
      entities,
      drawers,
      components,
      reloads,
      selection: kept,
      also,
      values: kept ? useStudio.getState().values : [],
      ...(info?.scene ? { info, scene: info.scene } : null),
    });
    void loadHints(mine, entities, true);
    const { keys, keysProblem } = useStudio.getState();
    if (keys === null && keysProblem === null) void loadKeys(mine);
    void refreshSounds();
    if (kept) await loadSelection();
  } catch (e) {
    if (mine === generation) fail(e);
  } finally {
    listed();
    if (mine === generation && useStudio.getState().reading) set({ reading: false });
  }
}

/** One picture of the paused game, and what the last step cost. */
export async function capture(): Promise<void> {
  const mine = generation;
  // The first picture of a game is the engine's longest: it says so while it is made.
  const first = !useStudio.getState().picture;
  if (first) set({ drawing: true });
  try {
    if (first) await warmUp(() => mine === generation);
    const frame = await call(commands.engineCapture(null)).finally(() => {
      if (first && mine === generation) set({ drawing: false });
    });
    if (mine !== generation) return;
    showFrame(frame);
    const profile = await call(commands.engineProfile()).catch(() => null);
    if (mine === generation) set({ profile: kept(useStudio.getState().profile, profile) });
  } catch (e) {
    if (mine === generation) fail(e);
  }
}

/**
 * The camera the engine draws through: the first entity with a `Camera` and a `Transform`.
 * An engine that cannot say (or a game without one) leaves the world and the frame as one.
 */
async function readView(): Promise<View | null> {
  try {
    const listed = JSON.parse(
      await call(commands.engineRead("world.entities", JSON.stringify({ with: ["Camera", "Transform"] }))),
    ) as { entities?: { id?: unknown }[] };
    const id = listed.entities?.[0]?.id;
    return typeof id === "string" ? cameraView(await call(commands.engineEntity(id))) : null;
  } catch {
    return null;
  }
}

async function loadSelection(): Promise<void> {
  const mine = generation;
  const entity = useStudio.getState().selection;
  if (!entity) return;
  try {
    // A nameless thing is told from its like by where it stood; its box is read beside, after a list being read.
    void Promise.all([seePlaces([entity]), loadBoxes()]);
    const [came, view] = await Promise.all([call(commands.engineEntity(entity)), readView()]);
    if (mine !== generation || useStudio.getState().selection !== entity) return;
    const values = sharedValues(useStudio.getState().values, came);
    const before = useStudio.getState().view;
    const same = before?.x === view?.x && before?.y === view?.y && before?.zoom === view?.zoom;
    set({ values, live: useStudio.getState().playing, ...(same ? {} : { view }) });
  } catch (e) {
    if (mine === generation) void (goneWithItsScene(e) ? refreshEntities(true) : fail(e));
  }
}

/** Where the picked things are drawn now. */
async function loadBoxes(): Promise<void> {
  const mine = generation;
  const ids = picked();
  const boxes = sharedBoxes(useStudio.getState().boxes, await boxesOf(ids).catch(() => []));
  if (mine === generation && picked().join() === ids.join()) set({ boxes });
}

/** The selected entity's values again, as the playing game has them now. */
export const refreshSelection = loadSelection;

/** The scene the game is in now, as the engine says it, for the bar to name. */
async function readScene(mine: number): Promise<void> {
  const info = await call(commands.engineInfo()).catch(() => null);
  if (mine !== generation || !info?.scene || info.scene === useStudio.getState().scene) return;
  set({ info, scene: info.scene });
}

/** The newest sound requests kept for the timeline. */
export const SOUNDS_KEPT = 400;
/** An engine without `audio.requests` is asked once per start, not twice a second. */
let soundsRefused = false;

/**
 * The sound requests since the last one seen. The engine answers from a step on, that
 * step included, so the last step seen is asked again and what was kept of it replaced.
 * A game back at an earlier step (reset) starts the list again.
 */
export async function refreshSounds(): Promise<void> {
  const mine = generation;
  const before = useStudio.getState();
  if (before.phase !== "ready" || soundsRefused) return;
  const rewound = before.sounds.some((s) => s.step > before.step);
  const since = rewound ? null : (before.sounds.at(-1)?.step ?? null);
  let heard: EngineSound[];
  try {
    heard = await call(commands.engineAudio(since));
  } catch (e) {
    if (mine === generation && /^E0412/.test(errorText(e))) soundsRefused = true;
    return; // the timeline has no sound marks; nothing else depends on them
  }
  if (mine !== generation) return;
  const kept = since === null ? [] : before.sounds.filter((s) => s.step < since);
  if (kept.length === before.sounds.length && heard.length === 0) return;
  const sounds = [...kept, ...heard].slice(-SOUNDS_KEPT);
  const same =
    sounds.length === before.sounds.length &&
    sounds.every((s, i) => s.step === before.sounds[i]!.step && s.name === before.sounds[i]!.name);
  if (!same) set({ sounds });
}

/** Readings that are only true while the game plays. */
const notPlaying = { playing: false, fps: null, live: false } as const;

async function loadKeys(mine: number): Promise<void> {
  try {
    const answer = await call(commands.engineKeys());
    if (mine === generation)
      set({ keys: resolveKeys(answer), keyLines: keyLines(answer), pointer: answer.pointer, keysProblem: null });
  } catch (e) {
    if (mine === generation) set({ keys: null, keysProblem: errorText(e) });
  }
}

/** Keys held while the keyboard goes to the game, and the input values last sent for them. */
const held = new Set<string>();
let sentInputs = new Map<string, InputValue>();

/** Where each stick of a gamepad is (`pad.ts`), by the engine's names, while the game has the keys. */
const sticks = new Map<string, number>();

function forgetKeys() {
  held.clear();
  sticks.clear();
  sentInputs = new Map();
}

function sendInputs() {
  const now = inputValues(useStudio.getState().keys ?? [], held, sticks);
  const changed = keysGoing(changedInputs(sentInputs, now), useStudio.getState().step);
  sentInputs = now;
  const mine = generation;
  return sendInputChanges(changed, (e) => {
    if (mine === generation) fail(e);
  });
}

/**
 * A key (its `KeyboardEvent.code`) went down or up while the keyboard goes to the game;
 * only a changed input is sent.
 */
export function keyChanged(code: string, down: boolean) {
  if (!useStudio.getState().keyboard || down === held.has(code)) return;
  if (down) held.add(code);
  else held.delete(code);
  sendInputs();
}

/** A stick of a gamepad moved, by its name (`PadLeftX`…), -1 to 1, while the game has the keys. */
export function stickMoved(name: string, value: number) {
  if (!useStudio.getState().keyboard || (sticks.get(name) ?? 0) === value) return;
  if (value === 0) sticks.delete(name);
  else sticks.set(name, value);
  sendInputs();
}

/** Gives the keyboard to the game or takes it back; taking it back lets go of every held key. */
export async function setKeyboard(on: boolean) {
  const state = useStudio.getState();
  if (state.keyboard === on || (on && (state.phase !== "ready" || !state.keys?.length))) return;
  set({ keyboard: on });
  if (!on) {
    held.clear();
    sticks.clear();
    await sendInputs();
  }
}

export function selectEntity(entity: string | null) {
  const { selection, also } = useStudio.getState();
  if (selection === entity) {
    if (also.length) set({ also: [], boxes: useStudio.getState().boxes.filter((b) => b.id === entity) });
    return;
  }
  const boxes = useStudio.getState().boxes.filter((b) => b.id === entity);
  set({ selection: entity, also: [], boxes, values: [], refused: null });
  void loadSelection();
}

/** Every picked thing, the one whose values are shown first. */
export function picked(): string[] {
  const { selection, also } = useStudio.getState();
  return selection ? [selection, ...also] : [];
}

/**
 * Adds a thing to the picked ones, or takes it out when it is one of them. The thing whose
 * values are shown stays the first picked; when it is taken out, the next takes its place.
 */
export function togglePicked(entity: string) {
  const { selection, also } = useStudio.getState();
  if (!selection) return selectEntity(entity);
  if (entity === selection) {
    const [next, ...rest] = also;
    selectEntity(next ?? null);
    if (rest.length) set({ also: rest });
    void loadBoxes();
    return;
  }
  set({ also: also.includes(entity) ? also.filter((id) => id !== entity) : [...also, entity] });
  void loadBoxes();
}

/** Picks exactly these things; the first is the one whose values are shown. */
export function selectEntities(ids: string[]) {
  const [first, ...rest] = ids;
  selectEntity(first ?? null);
  set({ also: rest });
  void loadBoxes();
}

function onEvent(mine: number, { event, picture }: Played) {
  if (mine !== generation) return;
  if (event.kind === "frame") {
    // Taken: the next picture leaves the door now, never a queue of them behind a slow window.
    void call(commands.enginePictureTaken()).catch(() => {});
    const now = performance.now();
    if (!fpsFrom) {
      fpsFrom = now;
      fpsFrames = 0;
      // The first picture of a play moves the step at once: waiting for a second of pictures
      // held it back a whole second after Play (1.08 s in the real app, 26 Nov).
      set({ step: event.step, frameMs: event.ms ?? 0 });
    } else {
      fpsFrames++;
      // A rate is shown once a whole second has been counted, then once a second.
      if (now - fpsFrom >= 1000) {
        set({ fps: (fpsFrames * 1000) / (now - fpsFrom), step: event.step, frameMs: event.ms ?? 0 });
        fpsFrom = now;
        fpsFrames = 0;
      }
    }
    showFrame(event, true, picture);
    return;
  }
  if (event.kind === "paused") {
    set(notPlaying);
    stoppedWhilePlaying();
    void readPause().then(() => refreshGame());
    return;
  }
  set({ ...notPlaying, problem: event.message, problemAt: "step", refusal: event.problem });
  void refreshGame();
}

export async function play(): Promise<void> {
  const state = useStudio.getState();
  if (state.playing) return;
  // Play over a script held at a line is Continue, and the game plays on.
  if (usePause.getState().pause) {
    stoppedWhilePlaying();
    return leaveStop("continue");
  }
  if (state.phase === "stopped") await startGame();
  if (useStudio.getState().phase !== "ready") return;
  const mine = generation;
  const channel = new Channel<ArrayBuffer>();
  channel.onmessage = (message) => onEvent(mine, readPlayed(message));
  fpsFrom = 0;
  set({ playing: true, ...fine, fps: null, live: false });
  try {
    // The engine remembers whether pictures are wanted; a game started hidden is told so.
    await call(commands.engineShow(displayShown)).catch(() => {});
    await call(commands.enginePlay(currentEngineSettings().frameRate, useStudio.getState().speed, channel));
  } catch (e) {
    if (mine === generation) {
      set(notPlaying);
      fail(e);
    }
  }
}

/**
 * Lets a script the debugger holds go: to its next line, or on until the step is over. A
 * game that was playing when it stopped plays on from Continue.
 */
export async function leaveStop(how: Going): Promise<void> {
  const mine = generation;
  try {
    const still = await go(how);
    if (mine !== generation) return;
    if (!still && playsOn() && how === "continue") await play();
    else await refreshGame();
  } catch (e) {
    // The step ended in the script's error, as it would have with nothing holding it.
    if (mine === generation) fail(e);
  }
}

/** Nothing is wrong any more: what stopped the game was answered. */
export const answered = () => set(fine);

export async function pause(): Promise<void> {
  const mine = generation;
  if (!useStudio.getState().playing) return;
  try {
    await call(commands.enginePause());
  } catch (e) {
    if (mine === generation) fail(e);
  }
  if (mine !== generation) return;
  set(notPlaying);
  await refreshGame();
}

/**
 * The Display came into view or left it (a hidden tab, a minimised window, another editor
 * in front). A playing game goes on either way; it draws only while it can be seen.
 */
export function setShown(shown: boolean) {
  if (displayShown === shown) return;
  displayShown = shown;
  usePause.setState({ display: shown });
  if (useStudio.getState().phase === "ready") void call(commands.engineShow(shown)).catch(() => {});
}

export const togglePlay = () => (useStudio.getState().playing ? pause() : play());

/**
 * Steps and seeks happen one after the other, in the order they were asked for: a picture
 * still on its way from one must not land on top of the next (a key pressed twice quickly,
 * a step back while the step before it is still being drawn).
 */
let inTurn: Promise<unknown> = Promise.resolve();
function inOrder<T>(run: () => Promise<T>): Promise<T> {
  const next = inTurn.then(run, run);
  inTurn = next.catch(() => {});
  return next;
}

export const stepOnce = () => inOrder(stepNow);

async function stepNow(): Promise<void> {
  const mine = generation;
  const state = useStudio.getState();
  if (state.phase !== "ready" || state.playing) return;
  // One step over a script held at a line: the step it is part way through is finished.
  if (usePause.getState().pause) {
    playsOn();
    return leaveStop("continue");
  }
  try {
    const at = await call(commands.engineStep(1));
    if (mine !== generation) return;
    set({ step: at.step, ...fine });
    await capture();
    await loadSelection();
    // The step may have ended early, at a breakpoint.
    await readPause();
  } catch (e) {
    if (mine === generation) fail(e);
  }
}

/** What a move of the game kept in another file (`scrub.ts`) needs of this one. */
export const game = {
  inOrder,
  set,
  fail,
  fine,
  notPlaying,
  showFrame,
  readPause,
  pickedIn,
  loadSelection,
  readScene,
  generation: () => generation,
};

/**
 * Begins comparing the game with its kept copy: both are played from their start with the
 * recorded input up to now, and the game stays paused there. Returns the kept game's picture.
 */
export async function beginComparison(): Promise<EngineFrame | null> {
  const mine = generation;
  if (useStudio.getState().phase !== "ready") return null;
  try {
    const frames = await call(commands.engineTrialBegin(frostPath()));
    if (mine !== generation) return null;
    set({ step: frames.after.step, ...notPlaying, ...fine });
    showFrame(frames.after);
    await refreshGame();
    return frames.before;
  } catch (e) {
    if (mine === generation) fail(e);
    return null;
  }
}

/** The speeds the transport offers, in the order its button goes through them. */
export const SPEEDS = [1, 2, 4, 0.25, 0.5] as const;

/** A playing game goes on at the new speed. */
export async function setSpeed(speed: number): Promise<void> {
  if (!Number.isFinite(speed) || speed <= 0) return;
  const state = useStudio.getState();
  if (state.speed === speed) return;
  set({ speed });
  if (!state.playing) return;
  await pause();
  await play();
}

export const nextSpeed = () => {
  const at = SPEEDS.indexOf(useStudio.getState().speed as (typeof SPEEDS)[number]);
  return setSpeed(SPEEDS[(at + 1) % SPEEDS.length]!);
};

/** Back to the files on disk: the scene is loaded again and the clock returns to zero. */
export async function resetGame(): Promise<void> {
  const mine = generation;
  const state = useStudio.getState();
  if (state.phase !== "ready") return;
  try {
    if (state.playing) {
      await call(commands.enginePause());
      if (mine === generation) set(notPlaying);
    }
    const at = await call(commands.engineReset());
    if (mine !== generation) return;
    forgetPause();
    set({ step: at.step, ...fine, refused: null });
    await refreshGame();
  } catch (e) {
    if (mine === generation) fail(e);
  }
}

/**
 * Opens another scene of the game at its start: a paused game at step 0, nothing picked.
 * What is set and edited from here on is written to that scene's file.
 */
export async function openScene(name: string): Promise<void> {
  const mine = generation;
  const state = useStudio.getState();
  if (state.phase !== "ready" || state.scene === name) return;
  try {
    if (state.playing) {
      await call(commands.enginePause());
      if (mine === generation) set(notPlaying);
    }
    await call(commands.engineScene(name));
    if (mine !== generation) return;
    selectEntity(null);
    set({ step: 0, scene: name, ...fine, refused: null });
    await refreshGame();
  } catch (e) {
    if (mine === generation) fail(e);
  }
}

/** Writes one field of the selected entity; the engine's refusal stays next to the field. */
export async function setField(component: string, field: string, value: EngineValue): Promise<boolean> {
  const mine = generation;
  const entity = useStudio.getState().selection;
  if (!entity) return false;
  const key = `${component}.${field}`;
  try {
    await call(commands.engineSet(entity, component, field, value));
  } catch (e) {
    if (mine === generation) set({ refused: { field: key, message: errorText(e) } });
    return false;
  }
  if (mine !== generation) return false;
  if (useStudio.getState().refused?.field === key) set({ refused: null });
  await afterWrite();
  return true;
}

/** After a write its picture is asked first, then the values: the engine answers in turn. */
async function afterWrite(): Promise<void> {
  await Promise.all([useStudio.getState().playing || capture(), loadSelection()]);
}

/** Sends a saved script to the running game; the answer lands in the reload list. */
export async function reloadScript(name: string, source: string): Promise<EngineReload | null> {
  const mine = generation;
  if (useStudio.getState().phase !== "ready") return null;
  let failure: string | null = null;
  let step = useStudio.getState().step;
  try {
    step = (await call(commands.engineReload(name, source))).step;
  } catch (e) {
    failure = errorText(e);
  }
  if (mine !== generation) return null;
  let reloads: EngineReload[] = [];
  try {
    reloads = await call(commands.engineReloads());
  } catch {
    /* the list below still shows this reload */
  }
  if (mine !== generation) return null;
  const last = reloads.at(-1);
  const mineInList = last && last.script === name && last.ok === (failure === null);
  const entry: EngineReload = mineInList
    ? last
    : { number: (last?.number ?? 0) + 1, script: name, step, ok: failure === null, error: failure };
  set({ reloads: mineInList ? reloads : [...reloads, entry] });
  if (!useStudio.getState().playing) await capture();
  return entry;
}

/** Where the given things are drawn on the frame, as the game stands now; a thing that draws nothing has none. */
export async function boxesOf(ids: readonly string[]): Promise<EntityBox[]> {
  const { picture, phase } = useStudio.getState();
  if (!picture || phase !== "ready" || !ids.length) return [];
  return boxesOfThings(picture, ids);
}

export interface FieldWrite {
  entity: string;
  component: string;
  field: string;
  value: EngineValue;
}

/**
 * Writes fields of any things at once (a move of several, a size and a place together) and
 * draws the paused game once. False when the engine refused one; the rest are still written.
 */
export async function setFields(writes: readonly FieldWrite[]): Promise<boolean> {
  const mine = generation;
  const done = await Promise.all(
    writes.map((w) =>
      call(commands.engineSet(w.entity, w.component, w.field, w.value)).then(
        () => true,
        () => false,
      ),
    ),
  );
  if (mine !== generation) return false;
  await afterWrite();
  return done.every(Boolean);
}

/** Draws the paused game with its physics over it, or plainly again. */
export async function setOverlay(on: boolean): Promise<void> {
  const mine = generation;
  try {
    const frame = await call(commands.engineOverlay(on));
    if (mine !== generation) return;
    set({ overlay: on });
    if (!useStudio.getState().playing) showFrame(frame);
  } catch (e) {
    // An engine that cannot draw it: the picture stays plain, and the caller says why.
    if (mine === generation) set({ overlay: false });
    throw e;
  }
}

/** Test helper. */
export function resetStudio() {
  generation++;
  forgetThingCosts();
  forgetKeys();
  soundsRefused = false;
  resetFeed();
  useStudio.setState(empty(), true);
}
