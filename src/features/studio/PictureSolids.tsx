/**
 * A 3D game's colliders over its picture. Bodies and zones, the same switch of the picture's
 * eye as in a 2D game, outlines every one: a box by its edges, a sphere, a capsule and a
 * cylinder by their rings, in the inks the 2D outlines have (a zone the engine watches dashed
 * and named). And the picked thing is outlined by its own collider whatever the switch says:
 * the box the engine gives a thing of the 3D world is the upright one around its bounds as
 * the camera sees them, which says less than the collider itself. One with no collider is marked where it stands, by
 * its place alone. What a press would pick is outlined the same way under the pointer, more
 * faintly, when the engine says it is there by its collider. All of it is the engine's answer in world units (`physics.read`), put on
 * the picture by the camera's own matrix; with no matrix nothing is drawn.
 */
import { type RefObject } from "react";
import clsx from "clsx";
import { useTx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import kit from "@/ui/kit/Kit.module.css";
import { REACH } from "./axis3d";
import { outlinedByCollider } from "./boxes";
import { placeNow, useAxes, worldFrame } from "./move3d";
import { usePick } from "./pick";
import { useEachPicture } from "./PictureBodies";
import { useShownMatrix } from "./PictureCars";
import { pathOf, project, silhouetteOf, type Px } from "./project3d";
import { usePlaced } from "./Rulers";
import { heldApart, outlineOf, sizeDeclared, solidsOf, type Solid } from "./shapes3d";
import { is3D } from "./space";
import { useStudio } from "./store";
import { useEye } from "./switches";
import styles from "./Eye.module.css";

const readSolids = async (): Promise<Solid[]> =>
  solidsOf(JSON.parse(await call(commands.engineRead("physics.read", "{}"))));

/**
 * How far from the picked thing's place its arrows, rings and handles reach on the picture,
 * letters and all; the gap under them, and a tag's height.
 */
const CLEAR = REACH + 20;
const GAP = 6;
const TAG = 18;

/** Half the width of the mark of a picked thing with no collider, in the picture's pixels. */
const MARK = 6;

const f = (n: number) => +n.toFixed(2);
/** How far a thing has gone, as the frame writes it: a sign and two places, or a bare 0. */
const gone = (n: number) => (Math.abs(n) < 0.005 ? "0" : `${n > 0 ? "+" : "−"}${Math.abs(n).toFixed(2)}`);

/**
 * The colliders, there only while they can be drawn: a 3D game whose switch shows them, or that
 * stands still. A playing game without the switch reads nothing of them, picture by picture.
 */
export function PictureSolids(props: Parameters<typeof SolidsOn>[0]) {
  const solid = useStudio((s) => is3D(s.components));
  const playing = useStudio((s) => s.playing);
  const bodies = useEye((s) => s.bodies);
  return solid && (bodies || !playing) ? <SolidsOn {...props} /> : null;
}

function SolidsOn({ stage, pic }: { stage: RefObject<HTMLDivElement | null>; pic: RefObject<HTMLDivElement | null> }) {
  const tx = useTx();
  const solid = useStudio((s) => is3D(s.components));
  const on = useEye((s) => s.bodies);
  const selection = useStudio((s) => s.selection);
  const also = useStudio((s) => s.also);
  const names = useStudio((s) => s.entities);
  const playing = useStudio((s) => s.playing);
  const hover = usePick((s) => s.hover);
  const pointed = hover && outlinedByCollider(hover) && !playing ? hover.id : null;
  // The outline of the picked thing, and of the one under the pointer, is read while the game
  // stands still; the switch reads every picture.
  const asked = solid && (on || ((selection !== null || pointed !== null) && !playing));
  const matrix = useShownMatrix(asked);
  const wanted = asked && matrix !== null;
  const solids = useEachPicture(wanted, readSolids);
  const placed = usePlaced(stage, pic);
  // The picked thing's own numbers, and its parent's place: where it stands in the world.
  const values = useStudio((s) => s.values);
  useAxes((s) => s.parent);
  const from = useAxes((s) => s.from);
  if (!wanted || !matrix || !solids || !placed) return null;
  const { width, height } = placed;
  const path = (of: Solid) =>
    outlineOf(of)
      .map((line) => pathOf(matrix, line.points, line.closed, width, height))
      .join("");
  const nameOf = (id: string) => names.find((e) => e.id === id)?.name ?? id;
  const picked = [selection, ...also].filter((id): id is string => id !== null);
  const pickedSolids = solids.filter((s) => picked.includes(s.entity));
  // The picked thing with no collider: a mark at its place, when that is in front of the camera.
  const bare = selection !== null && !playing && !solids.some((s) => s.entity === selection) && placeNow();
  const at: Px | null = bare ? project(matrix, bare, width, height) : null;
  /** The top-left corner of everything a zone draws: where its name stands. */
  const corner = (of: Solid): Px | null => {
    const points = outlineOf(of)
      .flatMap((line) => line.points)
      .map((p) => project(matrix, p, width, height))
      .filter((p): p is Px => p !== null);
    return points.length ? [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1]))] : null;
  };
  // Moved, turned or sized by hand while the game stands still, the thing is where it was put and
  // its collider where it was: the physics keeps that until the game steps, and the outline says so.
  const world = selection !== null && !playing && !also.length && values.length ? worldFrame() : null;
  const own = world && { ...world, size: sizeDeclared(values, world.scale) };
  const stale = (s: Solid) => own !== null && s.entity === selection && heldApart(s, own);
  const held = pickedSolids.find(stale);
  const holds = tx("where the physics holds it until the game steps");
  // Its words stand under the outline, and under whatever the thing is moved, turned or sized
  // by (as far from its place as the longest of them reaches, letter and all): never across them.
  const heldAt = ((): Px | null => {
    if (!held) return null;
    const points = outlineOf(held)
      .flatMap((line) => line.points)
      .map((p) => project(matrix, p, width, height))
      .filter((p): p is Px => p !== null);
    if (!points.length) return null;
    const stands = placeNow();
    const middle = stands && project(matrix, stands, width, height);
    const [left, low, high] = [
      Math.min(...points.map((p) => p[0])),
      Math.max(...points.map((p) => p[1]), middle ? middle[1] + CLEAR : -Infinity),
      Math.min(...points.map((p) => p[1]), middle ? middle[1] - CLEAR : Infinity),
    ];
    const x = Math.max(0, Math.min(left, width - 280));
    // Under them where the picture has room for a tag; else over them.
    return low + GAP + TAG <= height ? [x, low + GAP] : [x, Math.max(0, high - GAP - TAG)];
  })();
  // The one picked thing's name under its outline, as the frame has it; while it is pulled at
  // its arrows, with how far it has gone.
  const nameAt = ((): Px | null => {
    if (selection === null || also.length || playing) return null;
    // Its collider held where it was: the name goes with the thing, beside where it stands now.
    if (heldAt) {
      const stands = placeNow();
      const middle = stands && project(matrix, stands, width, height);
      return middle ? [Math.max(4, Math.min(middle[0] + 10, width - 60)), Math.min(middle[1] + 12, height - 24)] : null;
    }
    const points = at
      ? [at]
      : pickedSolids
          .flatMap((s) => outlineOf(s).flatMap((line) => line.points))
          .map((p) => project(matrix, p, width, height))
          .filter((p): p is Px => p !== null);
    if (!points.length) return null;
    const [left, low] = [Math.min(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))];
    return [Math.max(4, Math.min(left, width - 60)), Math.max(20, Math.min(low + GAP, height - 24))];
  })();
  const stands = from && placeNow();
  return (
    <>
      <svg
        className={clsx(styles.bodies, styles.solids)}
        style={{ left: placed.left, top: placed.top, width, height }}
        viewBox={`0 0 ${width} ${height}`}
        aria-hidden="true"
        data-testid="studio-solids"
      >
        {on && (
          <>
            <g className={styles.body}>
              {solids
                .filter((s) => !s.sensor)
                .map((s, i) => (
                  <path
                    key={`${s.entity}:${i}`}
                    d={path(s)}
                    data-entity={s.entity}
                    data-body={s.body}
                    data-shape={s.shape}
                  />
                ))}
            </g>
            <g className={styles.zone}>
              {solids
                .filter((s) => s.sensor)
                .map((s, i) => (
                  <path key={`${s.entity}:${i}`} d={path(s)} data-entity={s.entity} data-shape={s.shape} data-zone="" />
                ))}
            </g>
            <g className={styles.zoneName}>
              {solids
                .filter((s) => s.sensor)
                .map((s, i) => {
                  const [x, y] = corner(s) ?? [null, null];
                  const name = nameOf(s.entity);
                  return x === null ? null : (
                    <text key={`${s.entity}:${i}`} x={f(x + 3)} y={f(y - 4)}>
                      {tx`zone: ${name}`}
                    </text>
                  );
                })}
            </g>
          </>
        )}
        {pointed !== null && (
          <g className={styles.hover3}>
            {solids
              .filter((s) => s.entity === pointed)
              .map((s, i) => (
                <path key={`${s.entity}:${i}`} d={path(s)} data-hover={s.entity} data-shape={s.shape} />
              ))}
          </g>
        )}
        {(!playing || on) && (
          <g className={styles.picked3}>
            {pickedSolids.map((s, i) => (
              <path
                key={`${s.entity}:${i}`}
                className={stale(s) ? styles.stale3 : undefined}
                // The picked thing by the line round all of it, as depth frame 1's crate; held apart by the
                // physics, the same line dashed, where the physics holds it.
                d={silhouetteOf(
                  matrix,
                  outlineOf(s).flatMap((line) => line.points),
                  width,
                  height,
                )}
                data-picked={s.entity}
                data-shape={s.shape}
                data-stale={stale(s) ? "" : undefined}
              >
                {stale(s) && <title>{holds}</title>}
              </path>
            ))}
            {at && (
              <path
                d={`M${f(at[0] - MARK)} ${f(at[1])}H${f(at[0] + MARK)}M${f(at[0])} ${f(at[1] - MARK)}V${f(at[1] + MARK)}`}
                data-picked={selection}
                data-stands={`${f(at[0])} ${f(at[1])}`}
              />
            )}
          </g>
        )}
      </svg>
      {nameAt && (
        <span
          className={clsx(kit.name, styles.pickedName)}
          style={{ left: placed.left + nameAt[0], top: placed.top + nameAt[1] }}
          data-testid="studio-picked-name"
        >
          {nameOf(selection!)}
          {from && stands && (
            <span className={styles.axesBy} data-testid="studio-axes-gone">
              {`${gone(stands[0] - from[0])}, ${gone(stands[1] - from[1])}, ${gone(stands[2] - from[2])} m`}
            </span>
          )}
        </span>
      )}
      {heldAt && (
        <span
          className={clsx(kit.name, kit.nameNear, styles.staleName)}
          style={{ left: placed.left + heldAt[0], top: placed.top + heldAt[1] }}
          data-testid="studio-stale"
        >
          {holds}
        </span>
      )}
    </>
  );
}
