/**
 * Going back in the game: to a step, one step, or to where it stands played again; and a
 * drag along the rail: the picture follows the pointer through all that was played, back
 * and forth, and the game is put where the pointer lets go. While the drag lasts the host
 * keeps what was played; the seek that ends it cuts the tape there, as a press on the rail does.
 */
import { create } from "zustand";
import { useTx } from "@/platform/i18n";
import { call, commands, type EngineFrame, type EngineWound } from "@/platform/ipc";
import { offerFrame } from "./frames";
import { noteKept, useKept } from "./kept";
import { capture, game, pause, refreshEntities, refreshGame, refreshSelection, useStudio } from "./store";
import { forgetKeysLine } from "./loop";
import { keepAhead } from "./ahead";
import { kept } from "./settled";

/** No more often than this is the game asked for another moment. */
export const SCRUB_EVERY_MS = 100;

/** The moment the pointer is at, when the game was not asked for it yet. */
let wanted: number | null = null;
/** The request on its way: never two, since each plays the game to its moment. */
let going: Promise<void> | null = null;
let sentAt = -Infinity;
let timer: ReturnType<typeof setTimeout> | null = null;
/** Whether this drag asked the game for anything: one that did not is a plain press. */
let moved = false;
/** The moment shown by the drag has not had its things and values read yet. */
let unread = false;

/**
 * `slow`: the drag just ended found that this game cannot be gone back in quickly (it keeps
 * something where a kept moment does not reach). Said once, in the foot, until the next drag.
 */
export const useWinding = create<{
  slow: boolean;
  changed: boolean;
  returning: "opening" | "unavailable" | null;
  returningProject: string | null;
}>(() => ({ slow: false, changed: false, returning: null, returningProject: null }));

/**
 * What winding back says in the transport while it lasts: that the game's files changed since
 * it was left (it opens at the start), or that it cannot be wound back quickly. Null otherwise.
 */
export function useWindingNote(): { kind: string; words: string } | null {
  const tx = useTx();
  const project = useStudio((s) => s.project);
  const kind = useWinding(
    (s) => (s.returningProject === project ? s.returning : null) ?? (s.changed ? "changed" : s.slow ? "slow" : null),
  );
  if (kind === "opening") return { kind, words: tx("Opening the saved moment…") };
  if (kind === "unavailable")
    return { kind, words: tx("The saved moment could not be opened. You can play from here.") };
  if (kind === "changed") return { kind, words: tx("The game's files changed since; it opens at the start") };
  if (kind === "slow")
    return { kind, words: tx("This game cannot be wound back quickly: it keeps something in a script's local") };
  return null;
}
/** Whether that was said of the game that runs now. */
let said = false;

/**
 * How the moment on screen was reached when it was gone back to: where the game was played on
 * from, how many steps, what it took. It is of `step` only: the game moving on leaves it behind.
 */
export const useWound = create<{
  step: number | null;
  wound: EngineWound | null;
  /** The person's edits it was played before were brought forward into it (time frame 4). */
  brought?: boolean;
}>(() => ({
  step: null,
  wound: null,
}));

/**
 * The last step the rail reaches: where the game stands, or, gone back to a moment and while
 * the game plays along the run kept after it, that run's end, as the pictures say, until new
 * input ends it (then the pictures say none is kept).
 */
export function reachOf(step: number, playing: boolean, kept: { step: number | null; to: number | null }): number {
  return kept.to !== null && (playing || kept.step === step) ? Math.max(step, kept.to) : step;
}

/** The same, kept up to date for the foot. */
export function useReach(): number {
  const step = useStudio((s) => s.step);
  const playing = useStudio((s) => s.playing);
  // The reach alone: a playing game's every picture moves the kept store's step, not its reach.
  return useKept((kept) => reachOf(step, playing, kept));
}

function wound(frame: EngineFrame, brought = false): EngineFrame {
  useWound.setState({ step: frame.step, wound: frame.wound ?? null, brought });
  forgetKeysLine(frame.step);
  // What the lanes hold past the moment stays theirs while the run kept past it is the same run.
  keepAhead(frame.step, frame.keptTo ?? null, frame.wound?.changed ?? false);
  noteKept(frame);
  return frame;
}

/** What the engine says of drawing the picture shown, which a seek's answer brought. */
async function readProfile(mine: number): Promise<void> {
  const profile = await call(commands.engineProfile()).catch(() => null);
  if (mine === game.generation()) game.set({ profile: kept(useStudio.getState().profile, profile) });
}

/** Everything but the picture, which the answer brought: it is not drawn a second time. */
async function listsAfter(mine: number): Promise<void> {
  await readProfile(mine);
  await refreshGame(true);
}

/**
 * The game as it was at `step`: put there again with the input the engine recorded.
 * What came after is gone, as on a tape that is played over. A playing game is paused there.
 */
export function seekTo(step: number, sure = false): Promise<void> {
  // A drag along the rail asks many times; while one seek runs the rest are let go.
  if (useStudio.getState().seeking) return Promise.resolve();
  return game.inOrder(() => seekNow(step, sure));
}

/**
 * Plays the game again from its start to the step it stands at: the same game, for a tool
 * that must have watched all of it (who wrote each value).
 */
export function replayHere(): Promise<void> {
  return game.inOrder(() => seekNow(useStudio.getState().step, true));
}

/**
 * `sure`: go there even when the game already stands there: a drag moved it along its tape,
 * or a tool asks for the same moment played again.
 */
async function seekNow(step: number, sure = false): Promise<void> {
  const mine = game.generation();
  const state = useStudio.getState();
  if (state.phase !== "ready") return;
  const target = Math.max(0, Math.round(step));
  // Forward is only along the run kept after the moment the game was put at.
  const reach = reachOf(state.step, state.playing, useKept.getState());
  if (target === state.step && !state.playing && !sure) return;
  if (!state.playing && target > reach) return;
  game.set({ seeking: true });
  try {
    if (state.playing) {
      await call(commands.enginePause());
      if (mine === game.generation()) game.set(game.notPlaying);
    }
    const frame = wound(await call(commands.engineSeek(target)));
    if (mine !== game.generation()) return;
    game.set({ step: frame.step, ...game.fine });
    game.showFrame(frame);
    // Going back ends a stop: the game was played again to there, with nothing held.
    await game.readPause();
    await listsAfter(mine);
  } catch (e) {
    if (mine === game.generation()) game.fail(e);
  } finally {
    if (mine === game.generation()) game.set({ seeking: false });
  }
}

/**
 * The moment on screen was played before some of the person's edits (`wound.editsAfter`):
 * `bring` makes them again in it (the host's bring forward); not `bring`, it is gone to again
 * as it was played, which takes that back. The picture is the moment's either way.
 */
export function bringForward(bring: boolean): Promise<void> {
  return game.inOrder(async () => {
    const mine = game.generation();
    if (useStudio.getState().phase !== "ready") return;
    game.set({ seeking: true });
    try {
      const frame = await call(bring ? commands.engineBringForward() : commands.engineSeekAgain());
      if (mine !== game.generation()) return;
      wound(frame, bring);
      game.set({ step: frame.step, ...game.fine });
      game.showFrame(frame);
      await listsAfter(mine);
    } catch (e) {
      if (mine === game.generation()) game.fail(e);
    } finally {
      if (mine === game.generation()) game.set({ seeking: false });
    }
  });
}

/**
 * The game at `step` of the run the project records, not of what was played here: where a
 * failing test says the run first differs. The rail then goes over the recorded run.
 */
export function seekRecorded(step: number): Promise<void> {
  return game.inOrder(async () => {
    const mine = game.generation();
    if (useStudio.getState().phase !== "ready") return;
    game.set({ seeking: true });
    try {
      const frame = await call(commands.engineSeekRecorded(step));
      if (mine !== game.generation()) return;
      game.set({ step: frame.step, ...game.notPlaying, ...game.fine });
      game.showFrame(frame);
      await game.readPause();
      await listsAfter(mine);
    } catch (e) {
      if (mine === game.generation()) game.fail(e);
    } finally {
      if (mine === game.generation()) game.set({ seeking: false });
    }
  });
}

/**
 * The game back at the moment it was left, or at `at`, an earlier step of that session: what
 * was played then is played again from its start (the engine's tape, kept with the moment). When the game does not come to the same
 * world, its files changed since: it stands at its start, and the foot says so once.
 */
export function comeBack(at?: number): Promise<void> {
  return game.inOrder(async () => {
    const mine = game.generation();
    if (useStudio.getState().phase !== "ready") return;
    game.set({ seeking: true });
    useWinding.setState({ returning: "opening", returningProject: useStudio.getState().project, changed: false });
    // A departed game must not hold the editor's command queue forever. Its native call can
    // finish later, but that answer no longer belongs to this window's game.
    const left = Symbol("left");
    let off = () => {};
    const departed = new Promise<typeof left>((resolve) => {
      off = useStudio.subscribe(() => {
        if (mine !== game.generation()) resolve(left);
      });
    });
    try {
      const frame = await Promise.race([call(commands.engineComeBack(at ?? null)), departed]);
      if (frame === left) return;
      if (mine !== game.generation()) return;
      if (frame) {
        game.set({ step: frame.step, ...game.notPlaying, ...game.fine });
        game.showFrame(frame);
        await readProfile(mine);
      } else {
        useWinding.setState({ changed: true });
        game.set({ step: 0, ...game.notPlaying, ...game.fine });
        await capture();
      }
      await game.readPause();
      await refreshGame(true);
    } catch {
      if (mine === game.generation()) useWinding.setState({ returning: "unavailable" });
    } finally {
      off();
      if (useWinding.getState().returning === "opening") useWinding.setState({ returning: null });
      if (mine === game.generation()) game.set({ seeking: false });
    }
  });
}

/** One step back from where the game is once the steps before this one have landed. */
export const stepBack = () => game.inOrder(() => seekNow(useStudio.getState().step - 1));

async function learnWinding() {
  const quick = await call(commands.engineWindsQuickly()).catch(() => true);
  // A game started again is asked again.
  if (quick) said = false;
  else if (!said) {
    said = true;
    useWinding.setState({ slow: true });
  }
}

async function show(step: number): Promise<void> {
  try {
    if (useStudio.getState().playing) await pause();
    offerFrame(wound(await call(commands.engineScrub(step))));
    moved = unread = true;
  } catch {
    // The seek that ends the drag says what is wrong.
  }
}

/** The things and the picked one's values of the moment shown, once the pointer rests on it. */
async function readMoment(): Promise<void> {
  unread = false;
  await refreshEntities(true);
  await refreshSelection();
}

function pump() {
  if (going || timer) return;
  // The next moment's picture goes before the lists of this one: they are read when none is wanted.
  if (wanted === null) {
    if (unread) going = readMoment().finally(() => ((going = null), pump()));
    return;
  }
  const wait = sentAt + SCRUB_EVERY_MS - performance.now();
  if (wait > 0) {
    timer = setTimeout(() => {
      timer = null;
      pump();
    }, wait);
    return;
  }
  const step = wanted;
  wanted = null;
  sentAt = performance.now();
  going = show(step).finally(() => {
    going = null;
    pump();
  });
}

/** The pointer is at `step`: the picture of that moment comes as soon as the game gives it. */
export function scrubTo(step: number): void {
  if (useStudio.getState().phase !== "ready") return;
  // The latest wins: moments passed over on the way are not played.
  wanted = Math.max(0, Math.round(step));
  if (!moved && (useWinding.getState().slow || useWinding.getState().changed))
    useWinding.setState({ slow: false, changed: false, returning: null, returningProject: null });
  pump();
}

/** The pointer let go at `step`: the game stands there, and what came after is gone. */
export async function endScrub(step: number): Promise<void> {
  // The seek that ends the drag reads the lists of where it ends.
  wanted = null;
  unread = false;
  if (timer) clearTimeout(timer);
  timer = null;
  await going;
  const sure = moved;
  moved = false;
  await seekTo(step, sure);
  if (sure) await learnWinding();
}

/** The drag was given up: the game is where it was before it. */
export function cancelScrub(): Promise<void> {
  return endScrub(useStudio.getState().step);
}

/** Test helper. */
export function resetScrub() {
  wanted = null;
  going = null;
  sentAt = -Infinity;
  if (timer) clearTimeout(timer);
  timer = null;
  moved = unread = false;
  said = false;
  useWinding.setState({ slow: false, changed: false, returning: null, returningProject: null });
  useWound.setState({ step: null, wound: null });
}
