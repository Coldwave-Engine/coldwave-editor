/**
 * Scrubbing the time of day on a picked sun: a preview. Each hour sets the sun's turn, colour
 * and strength in the running game (the engine draws it; no file is touched), and Keep writes
 * them where the sun is written, its Transform's and its Light's lines together, one change
 * that one Undo takes back. The scene's lamps (skySource.ts) come on after sundown in the
 * preview and are as written again after it: nothing of a lamp is written. Put back (or picking something else, or leaving the game) sets the
 * running game back to what it had before the scrub began.
 */
import { create } from "zustand";
import { call, commands, type EngineValue } from "@/platform/ipc";
import { TURN_FIELDS } from "./partRows";
import type { Quat } from "./project3d";
import { setFields, useStudio } from "./store";
import { lampEnergyAt, useLamps } from "./skySource";
import { sunAt } from "./timeOfDay";
import { kept, quatOf } from "./turn3d";
import { noteTweak, writeTweaks } from "./tweaks";

/** The fields a time of day sets, each as `Component.field`. */
const FIELDS = [...TURN_FIELDS.map((f) => `Transform.${f}`), "Light.color", "Light.energy"] as const;

interface Preview {
  /** The sun in the running game. */
  entity: string;
  /** The hour shown. */
  hour: number;
  /** What the game had of each field before the scrub began. */
  before: Record<string, EngineValue>;
  /** What the preview has set of each, now. */
  now: Record<string, EngineValue>;
}

export const useSunPreview = create<{ preview: Preview | null }>(() => ({ preview: null }));

/** The picked thing's value of `Component.field` as the game holds it now. */
function held(key: string): EngineValue | undefined {
  const [component, field] = key.split(".") as [string, string];
  return useStudio
    .getState()
    .values.find((c) => c.component === component)
    ?.fields.find((f) => f.name === field)?.value;
}

/** The values of the sun at `hour`, each by `Component.field`. */
export function valuesAt(hour: number): Record<string, EngineValue> {
  const sun = sunAt(hour);
  const q = quatOf(sun.turn).map(kept) as unknown as Quat;
  const values: Record<string, EngineValue> = {
    "Light.color": { kind: "int", value: sun.color },
    "Light.energy": { kind: "number", value: sun.energy },
  };
  TURN_FIELDS.forEach((f, i) => (values[`Transform.${f}`] = { kind: "number", value: q[i]! }));
  return values;
}

const same = (a: EngineValue | undefined, b: EngineValue | undefined) =>
  !!a && !!b && a.kind === b.kind && "value" in a && "value" in b && a.value === b.value;

/** Writes `values` to the running game (those that differ from `from`), and draws the paused game once. */
async function show(entity: string, from: Record<string, EngineValue>, values: Record<string, EngineValue>) {
  for (const key of FIELDS) {
    if (same(from[key], values[key])) continue;
    const [component, field] = key.split(".") as [string, string];
    // oxlint-disable-next-line no-await-in-loop -- the engine takes these writes one at a time, in order
    await call(commands.engineSet(entity, component, field, values[key]!)).catch(() => null);
  }
  if (useStudio.getState().selection === entity) await setFields([]);
}

/** What each lamp is set to in the running game now, by entity, while a preview shows. */
let lampsShown: Record<string, number> = {};

/** The lamps at an hour whose sun stands `up`: on after sundown, off by day; only those that change. */
async function showLamps(up: number | null) {
  for (const lamp of useLamps.getState().lamps ?? []) {
    const energy = up === null ? lamp.energy : lampEnergyAt(lamp, up);
    if ((lampsShown[lamp.entity] ?? lamp.energy) === energy) continue;
    lampsShown[lamp.entity] = energy;
    // oxlint-disable-next-line no-await-in-loop -- the engine takes these writes one at a time, in order
    await call(commands.engineSet(lamp.entity, "Light", "energy", { kind: "number", value: energy })).catch(() => null);
  }
  if (up === null) lampsShown = {};
}

/** The latest hour asked while a write is under way: only the last is shown. */
let wanted: number | null = null;
let going: Promise<void> | null = null;

/** Shows the picked sun at `hour` in the running game, nothing written. */
export function previewHour(hour: number): Promise<void> {
  const entity = useStudio.getState().selection;
  if (!entity) return Promise.resolve();
  const was = useSunPreview.getState().preview;
  if (!was || was.entity !== entity) {
    const before: Record<string, EngineValue> = {};
    for (const key of FIELDS) {
      const value = held(key);
      if (!value) return Promise.resolve();
      before[key] = value;
    }
    useSunPreview.setState({ preview: { entity, hour, before, now: before } });
  } else useSunPreview.setState({ preview: { ...was, hour } });
  wanted = hour;
  going ??= (async () => {
    while (wanted !== null) {
      const next = wanted;
      wanted = null;
      const p = useSunPreview.getState().preview;
      if (!p) break;
      const values = valuesAt(next);
      // oxlint-disable-next-line no-await-in-loop -- sends only the latest wanted value, after the one before has landed
      await show(p.entity, p.now, values);
      // oxlint-disable-next-line no-await-in-loop -- sends only the latest wanted value, after the one before has landed
      await showLamps(sunAt(next).up);
      const after = useSunPreview.getState().preview;
      if (after?.entity === p.entity) useSunPreview.setState({ preview: { ...after, now: values } });
    }
  })().finally(() => (going = null));
  return going;
}

let gestures = 0;

/**
 * Keeps the hour shown: the fields that differ from before the scrub are written where the sun
 * is written, as one gesture (one Undo), the turn with its whole so a scene in degrees keeps them.
 */
export async function keepHour(): Promise<void> {
  await going;
  const p = useSunPreview.getState().preview;
  if (!p || useStudio.getState().selection !== p.entity) return;
  useSunPreview.setState({ preview: null });
  // Nothing of a lamp is written: each is as the scene writes it again.
  await showLamps(null);
  const gesture = `time of day ${++gestures}`;
  const whole = TURN_FIELDS.map((f) => (p.now[`Transform.${f}`] as { value: number }).value) as unknown as Quat;
  for (const key of FIELDS) {
    if (same(p.before[key], p.now[key])) continue;
    const [component, field] = key.split(".") as [string, string];
    noteTweak(
      component,
      field,
      p.now[key]!,
      p.before[key]!,
      p.entity,
      gesture,
      component === "Transform" ? whole : undefined,
    );
  }
  await writeTweaks();
}

/** The running game as it was before the scrub: nothing was written, so nothing is undone. */
export async function putBackHour(): Promise<void> {
  await going;
  const p = useSunPreview.getState().preview;
  if (!p) return;
  useSunPreview.setState({ preview: null });
  await show(p.entity, p.now, p.before);
  await showLamps(null);
}

/** Follows the game: a preview is put back when its sun is no longer picked or the game goes. */
export function installSunPreview(): () => void {
  return useStudio.subscribe((s, was) => {
    const p = useSunPreview.getState().preview;
    if (!p) return;
    if (s.project !== was.project || s.phase !== "ready") {
      useSunPreview.setState({ preview: null });
      lampsShown = {};
      return;
    }
    if (s.selection !== p.entity) {
      useSunPreview.setState({ preview: null });
      void show(p.entity, p.now, p.before).then(() => showLamps(null));
    }
  });
}
