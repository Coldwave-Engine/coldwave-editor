/**
 * The sun by the time of day, as the world frame's sky moves it (W6): up from the east at six,
 * 55° up due south at noon, down in the west at six in the evening. Its turn is the one a
 * scene writes in degrees (a sun shines along its turn's -z: pitched down by how far up it is,
 * yawed to where it stands round), its colour warm low in the sky and white high up, its
 * strength fading out as it sets. A pure function of the hour: nothing here asks the engine.
 */
import type { Angles } from "./turn3d";

/** One minute, as a part of an hour: the step of the Time field. */
export const MINUTE = 1 / 60;

/** How high the sun stands at noon, in degrees. */
const NOON_UP = 55;
/** Under the horizon the sun is held this far under it (and gives no light). */
const UNDER = 4;

export interface SunAt {
  /** Degrees above the horizon (under it, less than 0). */
  up: number;
  /** Degrees round from north, as a compass: 90 east at six, 180 south at noon. */
  round: number;
  /** As a scene writes it: `turn = { x, y, z }`. */
  turn: Angles;
  /** `Light.color`, 0xRRGGBB. */
  color: number;
  /** `Light.energy`, to a hundredth. */
  energy: number;
}

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
/** An angle in (-180, 180], as the engine reads a turn back. */
const short = (degrees: number) => {
  const a = (((degrees % 360) + 360) % 360) - 360;
  return a <= -180 ? a + 360 : a;
};

const upAt = (hour: number) => NOON_UP * Math.sin(((hour - 6) / 12) * Math.PI);
const roundAt = (hour: number) => (((90 + (hour - 6) * 15) % 360) + 360) % 360;

/** The sun at `hour` (0 to 24, a fraction is the minutes). */
export function sunAt(hour: number): SunAt {
  const up = upAt(hour);
  const round = roundAt(hour);
  // The frame's light: none under the horizon, warm and growing for its first 12°, then white.
  const [color, energy] =
    up < -1 ? [0xff9a5a, 0] : up < 12 ? [0xffa064, 3.4 * clamp((up + 1) / 6, 0, 1)] : [0xfff0dc, 4.2];
  return {
    up,
    round,
    turn: { x: -Math.max(up, -UNDER) + 0, y: short(round), z: 0 },
    color,
    energy: Math.round(energy * 100) / 100,
  };
}

/** How near a turn must be to an hour's to be that hour's, in degrees. */
const NEAR = 0.01;

/**
 * The hour a sun turned so stands for, when one does: its yaw says the hour, and its pitch
 * must be that hour's. Null for any other turn (a sun set by hand, or a scene's own).
 */
export function hourOf(turn: Angles): number | null {
  if (Math.abs(turn.z) > NEAR) return null;
  const round = (((turn.y % 360) + 360) % 360) as number;
  const hour = (6 + ((((round - 90) % 360) + 360) % 360) / 15) % 24;
  const at = sunAt(hour).turn;
  return Math.abs(at.x - turn.x) <= NEAR ? hour : null;
}

/** An hour as a clock says it, to the minute: "17:51", "6:00". */
export function clockOf(hour: number): string {
  const minutes = clamp(Math.round(hour * 60), 0, 24 * 60 - 1);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

/** The hour typed as "17:51" or "17"; null for anything that is not a time of a day. */
export function typedHour(text: string): number | null {
  const said = /^\s*(\d{1,2})(?::(\d{2}))?\s*$/.exec(text);
  if (!said) return null;
  const [hours, minutes] = [Number(said[1]), Number(said[2] ?? 0)];
  if (hours > 23 || minutes > 59) return null;
  return hours + minutes / 60;
}
