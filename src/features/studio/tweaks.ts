/**
 * A value changed while the game runs is kept: written back to the table of the thing in
 * the scene file, once the hand has left the slider, and marked on the rail. A thing a
 * script makes has no table; its values wait in a short list the agent can be handed.
 */
import { create } from "zustand";
import { call, commands, type EngineValue } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { fieldText, projectPath, sameValue } from "./model";
import { anglesOf } from "./turn3d";
import { setField, useStudio } from "./store";
import { sayNotWritten, wentBack } from "./unwritable";

export interface Tweak {
  /** The thing's name in the scene, or null for one a script makes. */
  name: string | null;
  /** What the person knows the thing by. */
  label: string;
  component: string;
  field: string;
  value: EngineValue;
  /** The thing in the running game, and the value before the hand moved it. */
  entity: string;
  before: EngineValue | null;
  /** Values set in one go that are one thing together (a turn's four numbers): undone and redone as one. */
  gesture?: string;
  /** The whole turn a 3D thing's number is one of: a scene that writes degrees keeps them. */
  turn?: readonly [number, number, number, number];
}

interface TweakState {
  /** Values written to the scene file, oldest first: marks on the rail. */
  written: { id: number; step: number; what: string; gesture?: string }[];
  /** Values that live only in the running game: there is no line to write them on. */
  unwritten: Tweak[];
  /** Every value set by hand since the game was opened, by `changedKey`: the Inspector keeps "Why?" seen there. */
  changed: string[];
  /** What each of those values was before a hand first set it: back at it (an undo), it is not marked. */
  was: Record<string, EngineValue | null>;
}

export const useTweaks = create<TweakState>(() => ({ written: [], unwritten: [], changed: [], was: {} }));

/** A value of a thing (by its name, or its id when it has none), as `changed` holds it. */
export const changedKey = (thing: string, component: string, field: string) => `${thing}:${component}.${field}`;

/**
 * Whether a value of a thing stands as a hand set it: set by hand since the game was opened,
 * and not what it was before that (undone, or typed back, it is the file's again).
 */
export function setByHand(s: TweakState, key: string, now: EngineValue | undefined): boolean {
  if (!s.changed.includes(key)) return false;
  const was = s.was[key];
  return !(was && now && sameValue(was, now));
}

/** A value is written once it has stood still this long. */
export const WRITES_AFTER_MS = 600;

const waiting = new Map<string, Tweak>();
let timer: ReturnType<typeof setTimeout> | null = null;
let counter = 0;
/** The text of a scene file as this module last left it, by path. */
const ownText = new Map<string, string>();
/** Our writes still under way: a report of the file changing waits for them. */
let writing: Promise<unknown> = Promise.resolve();
/**
 * Value steps by the number the host gave them: what undoing one puts back in the running game.
 * Several values for a turn kept in a scene's degrees: its four numbers are one step.
 */
const valueSteps = new Map<number, Tweak[]>();

/** Told when a value became an undoable step (the stack's counts changed). */
let onStep: ((scene: string) => void) | null = null;
export function onValueStep(listener: (scene: string) => void) {
  onStep = listener;
}

/** Told the steps, in the order they were made, that one gesture's values became. */
let onGesture: ((steps: number[]) => void) | null = null;
export function onValueGesture(listener: (steps: number[]) => void) {
  onGesture = listener;
}

const norm = (path: string) => path.replace(/\\/g, "/");

/**
 * Runs something that writes the scene file `path`, then notes the text it left there
 * (unless `has` says the running game does not have what was written).
 */
export function writingScene<T>(path: string, run: () => Promise<T>, has?: (result: T) => boolean): Promise<T> {
  const done = writing.then(run, run).then(async (result) => {
    const text = has && !has(result) ? null : await call(commands.fsReadText(path)).catch(() => null);
    if (text === null) ownText.delete(norm(path));
    else ownText.set(norm(path), text);
    return result;
  });
  writing = done.catch(() => {});
  return done;
}

/**
 * Runs something that writes scene files not known beforehand (an undo), then notes the
 * text left in those `files` names: the ones the running game already has.
 */
export function writingScenes<T>(run: () => Promise<T>, files: (result: T) => string[]): Promise<T> {
  const done = writing.then(run, run).then(async (result) => {
    for (const path of files(result)) {
      // oxlint-disable-next-line no-await-in-loop -- the scene files are read back one at a time after the write
      const text = await call(commands.fsReadText(path)).catch(() => null);
      if (text === null) ownText.delete(norm(path));
      else ownText.set(norm(path), text);
    }
    return result;
  });
  writing = done.catch(() => {});
  return done;
}

const key = (t: Tweak) => `${t.name ?? t.label}\n${t.component}.${t.field}`;
/** What a value set says: a text of several lines (a map's rows) is named, not written out. */
export const tweakText = (t: Tweak) =>
  t.value.kind === "text" && t.value.value.includes("\n")
    ? `${t.label} ${t.component}.${t.field}`
    : `${t.label} ${t.component}.${t.field} = ${fieldText(t.value)}`;

/**
 * What the rail says of a value set: a 3D thing's turn once, in the angles the Inspector shows
 * (to the whole degree), not the engine's four numbers; any other value as it is written.
 */
export function railText(t: Tweak): string {
  if (!t.turn) return tweakText(t);
  const [ax, ay, az] = Object.values(anglesOf(t.turn)).map((n: number) => String(Math.round(n) + 0));
  const label = t.label;
  return tx`${label} turned to ${ax}°, ${ay}°, ${az}°`;
}

/** The person set a value of the picked thing (or of `of`, another thing) in the running game. */
export function noteTweak(
  component: string,
  field: string,
  value: EngineValue,
  before: EngineValue | null = null,
  of?: string,
  gesture?: string,
  turn?: Tweak["turn"],
) {
  const { selection, entities } = useStudio.getState();
  const entity = entities.find((e) => e.id === (of ?? selection));
  if (!entity) return;
  const tweak = {
    name: entity.name ?? null,
    label: entity.name ?? entity.id,
    component,
    field,
    value,
    entity: entity.id,
    before,
    gesture,
    turn,
  };
  const changed = changedKey(tweak.label, component, field);
  if (!useTweaks.getState().changed.includes(changed))
    useTweaks.setState((s) => ({ changed: [...s.changed, changed], was: { ...s.was, [changed]: before } }));
  // A drag is one step: what the value was before the hand first moved it.
  const first = waiting.get(key(tweak));
  waiting.set(key(tweak), first ? { ...tweak, before: first.before } : tweak);
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void writeTweaks(), WRITES_AFTER_MS);
}

/** Writes what is waiting. Exported for tests and for leaving the game. */
export async function writeTweaks(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  const { project, scene, step: at } = useStudio.getState();
  const tweaks = [...waiting.values()];
  waiting.clear();
  const path = project && scene ? projectPath(project, scene) : null;
  if (!path || !scene) return;
  const file = path.replace(/\\/g, "/");
  const gestures = new Map<string, number[]>();
  for (const tweak of tweaks) {
    const name = tweak.name;
    let refusal: unknown = null;
    const step = name
      ? // oxlint-disable-next-line no-await-in-loop -- each tweak is written to the scene file after the one before, so no write is lost
        await writingScene(file, () =>
          call(
            commands.engineKeepValue(
              scene,
              name,
              tweak.component,
              tweak.field,
              tweak.value,
              tweak.turn ? [...tweak.turn] : null,
            ),
          ).catch((e: unknown) => {
            refusal = e;
            return 0;
          }),
        )
      : 0;
    // A folder that cannot be written: said, and the value goes back to what the file holds.
    if (refusal !== null && sayNotWritten(refusal)) {
      // oxlint-disable-next-line no-await-in-loop -- each tweak is written to the scene file after the one before, so no write is lost
      await putBack(tweak);
      continue;
    }
    const kept = step > 0;
    if (kept) {
      valueSteps.set(step, [...(valueSteps.get(step) ?? []).filter((t) => key(t) !== key(tweak)), tweak]);
      onStep?.(scene);
      if (tweak.gesture) gestures.set(tweak.gesture, [...(gestures.get(tweak.gesture) ?? []), step]);
    }
    // A turn's four numbers are one mark: the turn.
    const gesture = tweak.turn ? tweak.gesture : undefined;
    useTweaks.setState((s) =>
      kept
        ? gesture !== undefined && s.written.some((w) => w.gesture === gesture)
          ? {}
          : { written: [...s.written, { id: ++counter, step: at, what: railText(tweak), gesture }] }
        : { unwritten: [...s.unwritten.filter((u) => key(u) !== key(tweak)), tweak] },
    );
  }
  for (const steps of gestures.values()) onGesture?.([...new Set(steps)].sort((a, b) => a - b));
}

/** A value whose write was refused is the file's again: in the running game, and on the card when its thing is picked. */
async function putBack(tweak: Tweak): Promise<void> {
  if (!tweak.before) return;
  const { entities, selection } = useStudio.getState();
  const entity = (tweak.name ? entities.find((e) => e.name === tweak.name)?.id : null) ?? tweak.entity;
  if (selection === entity) await setField(tweak.component, tweak.field, tweak.before);
  else await call(commands.engineSet(entity, tweak.component, tweak.field, tweak.before)).catch(() => null);
  wentBack(tweak.component, tweak.field);
}

/**
 * Whether the scene file `path`, reported as changed, holds exactly what this module left
 * there: then the running game has it already. Anything else is somebody's edit, however
 * soon after ours it comes.
 */
export async function isOwnContent(path: string): Promise<boolean> {
  await writing;
  const ours = ownText.get(norm(path));
  if (ours === undefined) return false;
  const now = await call(commands.fsReadText(path)).catch(() => null);
  return now === ours;
}

/**
 * A value step was undone or redone by the host (its scene file is as it was on the other
 * side of the step): the running game takes the value too, and the file is ours as it stands.
 */
export async function valueStepMoved(step: number, direction: "undo" | "redo"): Promise<string | null> {
  const { project, scene } = useStudio.getState();
  const path = project && scene ? projectPath(project, scene) : null;
  const tweaks = valueSteps.get(step);
  // A step from before this window knew the game: the scene file changed like any other
  // edit from outside, and the game reloads it.
  if (!tweaks?.length) {
    if (path) ownText.delete(norm(path));
    return null;
  }
  if (path) await writingScene(norm(path), async () => {});
  for (const tweak of tweaks) {
    const value = direction === "undo" ? tweak.before : tweak.value;
    // The thing as it is now: one made again since (a part put on it or taken off) has its
    // name and a new id.
    const { entities, selection } = useStudio.getState();
    const entity = (tweak.name ? entities.find((e) => e.name === tweak.name)?.id : null) ?? tweak.entity;
    // Through the store when the thing is the picked one, so its card shows the value too.
    // oxlint-disable-next-line no-await-in-loop -- the engine takes these writes one at a time, in order
    if (value && selection === entity) await setField(tweak.component, tweak.field, value);
    // oxlint-disable-next-line no-await-in-loop -- the engine takes these writes one at a time, in order
    else if (value) await call(commands.engineSet(entity, tweak.component, tweak.field, value)).catch(() => null);
  }
  const said = tweaks[0]!;
  // A turn is named by the turn undone or done again, as its mark is.
  if (said.turn) return railText(said);
  return tweakText({ ...said, value: (direction === "undo" ? said.before : said.value) ?? said.value });
}

/** What to hand the agent so the values a script sets become the game's. */
export function unwrittenTask(): string | null {
  const { unwritten } = useTweaks.getState();
  if (unwritten.length === 0) return null;
  const lines = unwritten.map((t) => `- ${tweakText(t)}`).join("\n");
  return `While the game ran I set these values by hand and want them kept. The things are made by a script, so the scene file has no line for them. Change the script so they start with these values:\n${lines}`;
}

export function forgetUnwritten() {
  useTweaks.setState({ unwritten: [] });
}

export function resetTweaks() {
  if (timer) clearTimeout(timer);
  timer = null;
  waiting.clear();
  ownText.clear();
  valueSteps.clear();
  useTweaks.setState({ written: [], unwritten: [], changed: [], was: {} });
}
