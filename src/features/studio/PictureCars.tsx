/**
 * Bodies and zones in a 3D game, the same switch of the picture's eye: every car's four
 * wheels, each a ring of the wheel's own radius turned as the engine turns it, with a spoke
 * that shows it roll and the line its spring moves along, in another ink while the wheel is
 * off the ground; and every joint's two points, the line between them, and the line a hinge
 * turns about or a slider moves along. All of it is the engine's answer in world units, put
 * on the picture by the camera's own matrix, which the picture carries (`project3d`). A
 * picture with no matrix (a 2D game, an older engine) has nothing drawn here; the eye's
 * switch says why.
 */
import { useEffect, useState, type RefObject } from "react";
import { call, commands, type EnginePhysics, type EngineVehicle } from "@/platform/ipc";
import { lastShown, onShown } from "./frames";
import { useEachPicture } from "./PictureBodies";
import { add, pathOf, pointOf, project, rim, rotate, turnOf, unrotate, type Vec3 } from "./project3d";
import { usePlaced } from "./Rulers";
import { is3D } from "./space";
import { useStudio } from "./store";
import { useEye } from "./switches";
import styles from "./Eye.module.css";

/**
 * The camera's matrix of the picture on screen, followed picture by picture; null when it
 * carries none. Only while `on` (what reads it would draw something): off, it is not followed,
 * and a moving camera's pictures do not draw the part that reads it again for nothing.
 */
export function useShownMatrix(on = true): readonly number[] | null {
  const [matrix, setMatrix] = useState(() => lastShown()?.matrix ?? null);
  useEffect(() => {
    if (!on) return;
    const follow = (now: readonly number[] | null) =>
      setMatrix((was) => (was && now && was.every((n, i) => n === now[i]) ? was : now));
    follow(lastShown()?.matrix ?? null);
    return onShown((shown) => follow(shown.matrix));
  }, [on]);
  return on ? matrix : null;
}

/**
 * Whether nothing can be put on the picture: the game is 3D and the picture shown carries no
 * matrix, as an engine from before the matrix draws it. Not so before any picture is shown.
 */
export function useBlind(): boolean {
  const solid = useStudio((s) => is3D(s.components));
  // Only whether the picture carries a matrix is followed, not the matrix: what asks this (the
  // picture's toolbar) is drawn again when that changes, never with each picture of a moving camera.
  const blindNow = () => {
    const shown = lastShown();
    return shown !== null && shown.matrix === null;
  };
  const [blind, setBlind] = useState(blindNow);
  useEffect(() => onShown(() => setBlind(blindNow())), []);
  return solid && blind;
}

const readPhysics = (): Promise<EnginePhysics> => call(commands.enginePhysics());

/** Half the length an axis is drawn at, in the picture's pixels: a direction has no length of its own. */
const AXIS = 14;
/** A joint's point, and a wheel whose radius the engine did not say, as a dot of this radius in pixels. */
const DOT = 3;

const f = (n: number) => +n.toFixed(2);

/** One wheel of a car in the world: its middle, its rim, its spoke, and the two ends of its spring's line. */
export interface WheelLines {
  middle: Vec3;
  touching: boolean;
  /** Null when the engine did not say the wheel's radius: the wheel is then a dot at its middle. */
  rim: Vec3[] | null;
  spoke: [Vec3, Vec3] | null;
  /** Null when the engine said neither the car's body nor what its springs are made of. */
  spring: [Vec3, Vec3] | null;
}

/** The wheel `index` of a car as lines of the world; null when the engine left a number of it out. */
export function wheelLines(car: EngineVehicle, index: number): WheelLines | null {
  const wheel = car.wheels[index];
  const middle = wheel ? pointOf(wheel.x, wheel.y, wheel.z) : null;
  const turn = wheel ? turnOf(wheel.qx, wheel.qy, wheel.qz, wheel.qw) : null;
  if (!wheel || !middle || !turn) return null;
  const radius = car.radius !== null && car.radius > 0 ? car.radius : null;
  const { body, hang, travel } = car;
  const [place, about] = body
    ? [pointOf(body.x, body.y, body.z), turnOf(body.qx, body.qy, body.qz, body.qw)]
    : [null, null];
  let spring: [Vec3, Vec3] | null = null;
  if (place && about && hang !== null && travel !== null) {
    // The spring runs along the body's own up: its top is where the wheel's middle is with
    // the spring in (`hang`, in the body's frame), its bottom `travel` under that.
    const up = rotate(about, [0, 1, 0]);
    const own = unrotate(about, add(middle, place, -1));
    const top = add(middle, up, hang - own[1]);
    spring = [top, add(top, up, -travel)];
  }
  return {
    middle,
    touching: wheel.touching,
    rim: radius === null ? null : rim(middle, turn, radius),
    spoke: radius === null ? null : [middle, add(middle, rotate(turn, [0, 1, 0]), radius)],
    spring,
  };
}

export function PictureCars({
  stage,
  pic,
}: {
  stage: RefObject<HTMLDivElement | null>;
  pic: RefObject<HTMLDivElement | null>;
}) {
  const on = useEye((s) => s.bodies);
  const matrix = useShownMatrix(on);
  const physics = useEachPicture(on && matrix !== null, readPhysics);
  const placed = usePlaced(stage, pic);
  if (!on || !matrix || !physics || !placed) return null;
  if (physics.vehicles.length + physics.joints.length === 0) return null;
  const { width, height } = placed;
  const path = (points: readonly Vec3[], closed = false) => pathOf(matrix, points, closed, width, height);
  return (
    <svg
      className={styles.bodies}
      style={{ left: placed.left, top: placed.top, width, height }}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      data-testid="studio-cars"
    >
      {physics.vehicles.map((car) =>
        car.wheels.map((_, i) => {
          const lines = wheelLines(car, i);
          const at = lines && project(matrix, lines.middle, width, height);
          // A wheel behind the camera is on no picture.
          if (!lines || !at) return null;
          return (
            <g
              key={`${car.entity}:${i}`}
              className={lines.touching ? styles.wheel : styles.wheelAir}
              data-entity={car.entity}
              data-wheel={i}
              data-touching={lines.touching}
              data-at={`${f(at[0])} ${f(at[1])}`}
            >
              {lines.spring && <path className={styles.spring} d={path(lines.spring)} data-spring="" />}
              {lines.rim && lines.spoke ? (
                <path d={path(lines.rim, true) + path(lines.spoke)} data-rim="" />
              ) : (
                <circle cx={f(at[0])} cy={f(at[1])} r={DOT} />
              )}
            </g>
          );
        }),
      )}
      {physics.joints.map((joint, i) => {
        const a = pointOf(joint.a.x, joint.a.y, joint.a.z);
        const b = pointOf(joint.b.x, joint.b.y, joint.b.z);
        if (!a || !b) return null;
        const [pa, pb] = [project(matrix, a, width, height), project(matrix, b, width, height)];
        // The line it turns about or moves along, through the point it holds: a direction, drawn a fixed length.
        const axis = pointOf(joint.axis.x, joint.axis.y, joint.axis.z);
        const towards = pa && axis ? project(matrix, add(a, axis), width, height) : null;
        const [dx, dy] = pa && towards ? [towards[0] - pa[0], towards[1] - pa[1]] : [0, 0];
        const long = Math.hypot(dx, dy);
        const [ux, uy] = long > 0.01 ? [(dx / long) * AXIS, (dy / long) * AXIS] : [0, 0];
        return (
          <g key={`${joint.entity}:${i}`} className={styles.joint3} data-entity={joint.entity} data-kind={joint.kind}>
            <path className={styles.jointLine} d={path([a, b])} />
            {pa && long > 0.01 && (
              <path
                className={styles.jointAxis}
                d={`M${f(pa[0] - ux)} ${f(pa[1] - uy)}L${f(pa[0] + ux)} ${f(pa[1] + uy)}`}
                data-axis=""
              />
            )}
            {pa && <circle cx={f(pa[0])} cy={f(pa[1])} r={DOT} data-anchor="a" />}
            {pb && <circle cx={f(pb[0])} cy={f(pb[1])} r={DOT} data-anchor="b" />}
          </g>
        );
      })}
    </svg>
  );
}
