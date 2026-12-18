/**
 * A 3D thing's turn as three angles a person reads and types, and as the four numbers the
 * engine keeps (`Transform`'s `qx`, `qy`, `qz`, `qw`: a quaternion). The angles are the ones a
 * scene file writes, `turn = { x, y, z }` in degrees, in the engine's own order (its
 * reference, r183): yaw about y, then pitch about x, then roll about z. The game and its file
 * hold the four numbers; the angles are only how they are shown and set.
 */
import type { Quat } from "./project3d";

/** A turn in degrees: x is the pitch, y the yaw, z the roll. */
export interface Angles {
  x: number;
  y: number;
  z: number;
}

const RAD = Math.PI / 180;

/** The four numbers of a turn given in degrees, as the engine makes them of a scene's `turn`. */
export function quatOf({ x, y, z }: Angles): Quat {
  const [sx, cx] = [Math.sin((x * RAD) / 2), Math.cos((x * RAD) / 2)];
  const [sy, cy] = [Math.sin((y * RAD) / 2), Math.cos((y * RAD) / 2)];
  const [sz, cz] = [Math.sin((z * RAD) / 2), Math.cos((z * RAD) / 2)];
  // Yaw times pitch, then that times roll.
  const [ax, ay, az, aw] = [cy * sx, sy * cx, -sy * sx, cy * cx];
  return [ax * cz + ay * sz, ay * cz - ax * sz, aw * sz + az * cz, aw * cz - az * sz];
}

/** How near straight up or down a pitch is taken to be it: there yaw and roll are one turn. */
const POLE = 1 - 1e-9;

/**
 * The angles of a turn the engine keeps: a pitch from -90 to 90, a yaw and a roll from -180
 * to 180. A turn that is not one long (a hand wrote one of the four) is read as the turn it
 * points along; one with no length at all is no turn. Pitched straight up or down, yaw and
 * roll turn about the same line: the whole of it is said as yaw, and the roll is 0.
 */
export function anglesOf(turn: Quat): Angles {
  const long = Math.hypot(...turn);
  if (!(long > 0) || !Number.isFinite(long)) return { x: 0, y: 0, z: 0 };
  const [x, y, z, w] = [turn[0] / long, turn[1] / long, turn[2] / long, turn[3] / long];
  // The turn as it moves the world's axes: the entries of yaw × pitch × roll that name each angle.
  const down = 2 * (y * z - w * x);
  if (Math.abs(down) > POLE) {
    const yaw = Math.atan2(-2 * (x * z - w * y), 1 - 2 * (y * y + z * z));
    return { x: -Math.sign(down) * 90, y: yaw / RAD, z: 0 };
  }
  return {
    // Plus 0: no angle is ever -0.
    x: Math.asin(-down) / RAD + 0,
    y: Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y)) / RAD,
    z: Math.atan2(2 * (x * y + w * z), 1 - 2 * (x * x + z * z)) / RAD,
  };
}

/** An angle as the Inspector shows it: to a hundredth of a degree, with no tail and no "-0". */
export function shownAngle(degrees: number): string {
  const near = Math.round(degrees * 100) / 100;
  return String(near === 0 ? 0 : near);
}

/** One of the four as it is written to the game: to the seven places a 32-bit number holds. */
export const kept = (n: number) => {
  const near = +n.toFixed(7);
  return near === 0 ? 0 : near;
};

/**
 * The four numbers after one angle is set to `degrees`, the other two as the turn has them
 * now. An angle typed as it is shown changes nothing: the turn stays the engine's own four.
 */
export function withAngle(turn: Quat, axis: keyof Angles, degrees: number): Quat {
  const now = anglesOf(turn);
  if (shownAngle(now[axis]) === shownAngle(degrees)) return turn;
  const [x, y, z, w] = quatOf({ ...now, [axis]: degrees });
  return [kept(x), kept(y), kept(z), kept(w)];
}
