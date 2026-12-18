/**
 * Where a game's time of day comes from (the world frame's sky, W6), so the Time of day section
 * reads the same whatever the engine has: on r198, a thing with a sun `Light` (its Transform's
 * turn and the Light's colour and strength follow the hour: timeOfDay.ts, sunPreview.ts); with
 * the engine's `Sky` part (`Sky = { time, turn, shadows, reach, haze, haze_far }`, engine main),
 * the thing with the Sky, its `time` the hour itself. The section, its Lamps row and its
 * sentence ask this, not the parts.
 *
 * Lamps are the scene's point and spot lights. On r198 they follow the hour in the preview only
 * (the editor sets each one's strength; nothing of a lamp is ever written). The r251 engine
 * supports Light.night under a Sky, but this preview does not opt lamps into that rule.
 */
import { create } from "zustand";
import type { EngineComponentValues } from "@/bindings";
import { call, commands } from "@/platform/ipc";
import { useStudio } from "./store";

export type SkySource =
  /** r198: a thing with a sun Light; the hour is worked out from its turn. */
  | { kind: "sun-light"; entity: string }
  /** The engine's Sky part: `Sky.time` is the hour. */
  | { kind: "sky"; entity: string };

/** This preview changes energy only; it does not write Light.night into the played game. */
export const LAMPS_FOLLOW_IN_GAME = false;

const textOf = (values: readonly EngineComponentValues[], part: string, field: string) => {
  const held = values.find((c) => c.component === part)?.fields.find((f) => f.name === field)?.value;
  return held?.kind === "text" ? held.value : null;
};

/** The picked thing's time of day, if it holds one: a Sky, else a sun Light. */
export function skySourceOf(entity: string | null, values: readonly EngineComponentValues[]): SkySource | null {
  if (!entity) return null;
  if (values.some((c) => c.component === "Sky")) return { kind: "sky", entity };
  if (textOf(values, "Light", "kind") === "sun") return { kind: "sun-light", entity };
  return null;
}

/** A lamp: a point or spot Light of the scene, with the strength it is written with. */
export interface Lamp {
  entity: string;
  name: string | null;
  energy: number;
}

export const useLamps = create<{ lamps: Lamp[] | null }>(() => ({ lamps: null }));

/** The lamps of a Light's values; null when it is not a lamp. */
export function lampOf(entity: string, name: string | null, values: readonly EngineComponentValues[]): Lamp | null {
  const kind = textOf(values, "Light", "kind");
  if (kind !== "point" && kind !== "spot") return null;
  const energy = values.find((c) => c.component === "Light")?.fields.find((f) => f.name === "energy")?.value;
  return { entity, name, energy: energy?.kind === "number" && energy.value !== null ? energy.value : 1 };
}

/** Reads which of the running game's things are lamps, and their strength. */
export async function readLamps(): Promise<void> {
  const { entities } = useStudio.getState();
  const read = await Promise.all(
    entities.map(async (e) => {
      const values = await call(commands.engineEntity(e.id)).catch(() => null);
      return values ? lampOf(e.id, e.name, values) : null;
    }),
  );
  useLamps.setState({ lamps: read.filter((l): l is Lamp => l !== null) });
}

/** How strong a lamp is at an hour whose sun stands `up` degrees: its own after sundown, none by day. */
export const lampEnergyAt = (lamp: Lamp, up: number) => (up > 0 ? 0 : lamp.energy);
