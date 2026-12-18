/**
 * What the picked thing of a 3D game is moved by, over its picture, while Move is in hand, as
 * the frame draws it: an arrow along each of three axes from the thing's place (the world's,
 * or the thing's own with the axes tool pressed), x, y and z in their inks; a square on each of
 * the three planes between them, in the ink of the axis across it; and a ring at the middle. A
 * pull at an arrow moves the thing along that axis and no other, a pull at a square across
 * that plane, a pull at the ring across the screen, so that the thing stays under the pointer;
 * Escape puts it back. While it is pulled the ground under it is ruled in half metres, and its
 * name (under its outline, `PictureSolids`) carries how far it has gone. The handles stand where the engine says the thing is, after
 * each place it was given. An arrow that points at the camera, or a square seen edge on, is
 * not drawn: there is nothing of it to pull at. A thing under another has them at its place in
 * the world; only when a parent's place is not known has it none, and the words say so.
 */
import { useEffect, useRef, type PointerEvent, type RefObject } from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import kit from "@/ui/kit/Kit.module.css";
import { alongAxis, arrowsOf, onPlane, rayAt, type Arrow, type Axis } from "./axis3d";
import { useTool } from "./handles";
import { useHandlesOn } from "./handlesOn";
import { handleAxes, placeNow, useAxes, whyNoArrows, type Plane } from "./move3d";
import { useShownMatrix } from "./PictureCars";
import { pathOf, project, type Px, type Vec3 } from "./project3d";
import { usePlaced } from "./Rulers";
import { is3D } from "./space";
import { useStudio } from "./store";
import styles from "./Eye.module.css";

/** A press becomes a pull once the pointer has gone this far. */
const SLOP = 3;
/** Where an arrow's shaft begins, as a share of its length; its head's length and half its width, in pixels. */
const FROM = 0.12;
const HEAD = 11;
const HALF = 4.5;
/** A plane's square, as shares of an arrow's length along its two axes; one smaller on the picture than this is not drawn. */
const NEAR = 0.22;
const FAR = 0.46;
const SMALLEST = 40;
/** The middle ring's radius, in pixels. */
const RING = 5;
/** The ground ruled under a pulled thing: this far round it, a line each this far, in the world's units. */
const ROUND = 2.8;
const EACH = 0.5;

const f = (n: number) => +n.toFixed(1);
const PLANES: readonly [Plane, Axis, Axis, Axis][] = [
  ["xy", "x", "y", "z"],
  ["xz", "x", "z", "y"],
  ["yz", "y", "z", "x"],
];
const plus = (a: Vec3, d: Vec3, by: number): Vec3 => [a[0] + d[0] * by, a[1] + d[1] * by, a[2] + d[2] * by];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

interface Held {
  handle: Axis | Plane | "view";
  /** The handle pressed, which holds the pointer while it is pulled. */
  at: Element;
  /** The thing's place and the camera as the press began. */
  origin: Vec3;
  matrix: readonly number[];
  /** An arrow's way and where on it the press was; or a plane's normal and where on it the press was. */
  dir: Vec3;
  t0: number;
  hit: Vec3 | null;
  x: number;
  y: number;
  moved: boolean;
  /** The pull is under way in the game. */
  begun: boolean;
}

/** An arrow as the frame draws it: its shaft, and the head at its tip. */
function shapeOf({ from, to }: Arrow): { shaft: string; head: string } {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const long = Math.hypot(dx, dy) || 1;
  const [ux, uy] = [dx / long, dy / long];
  const [ax, ay] = [from[0] + dx * FROM, from[1] + dy * FROM];
  return {
    shaft: `M${f(ax)} ${f(ay)}L${f(to[0] - ux * 9)} ${f(to[1] - uy * 9)}`,
    head: `M${f(to[0])} ${f(to[1])}l${f(-ux * HEAD - uy * HALF)} ${f(-uy * HEAD + ux * HALF)}l${f(uy * HALF * 2)} ${f(-ux * HALF * 2)}z`,
  };
}

/** The move handles, there only while they stand on the picture (`handlesOn.ts`). */
export function PictureAxes(props: Parameters<typeof AxesOn>[0]) {
  return useHandlesOn("move") ? <AxesOn {...props} /> : null;
}

function AxesOn({
  stage,
  pic,
  onDrag,
}: {
  stage: RefObject<HTMLDivElement | null>;
  pic: RefObject<HTMLDivElement | null>;
  /** A pull began: the click that ends it is not a pick. */
  onDrag: () => void;
}) {
  const tx = useTx();
  const solid = useStudio((s) => is3D(s.components));
  const tool = useTool((s) => s.tool);
  const selection = useStudio((s) => s.selection);
  const several = useStudio((s) => s.also.length > 0);
  const playing = useStudio((s) => s.playing);
  // Read with the values, and with the parent's place: the arrows stand where the engine says the thing is.
  const values = useStudio((s) => s.values);
  const matrix = useShownMatrix();
  const placed = usePlaced(stage, pic);
  const { hover, picked, pulling } = useAxes();
  const svg = useRef<SVGSVGElement>(null);
  const held = useRef<Held | null>(null);
  const on = solid && tool === "move" && selection !== null && !several && !playing;

  const drop = () => {
    const h = held.current;
    held.current = null;
    if (h?.moved) void executeAction("studio.axis.end", { keep: false });
  };
  // Escape puts the thing back, whatever has the keys.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !held.current) return;
      e.preventDefault();
      e.stopPropagation();
      drop();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);
  // The arrows gone (another tool, another thing, the game playing): no arrow is under the pointer.
  useEffect(() => {
    if (!on && useAxes.getState().hover) useAxes.setState({ hover: null });
  }, [on]);

  if (!on || !placed || !values.length) return null;
  if (whyNoArrows() === "parent")
    return (
      <span
        className={clsx(kit.name, kit.nameNear, styles.axesNote)}
        style={{ left: placed.left + 8, top: placed.top + placed.height - 8 }}
        data-testid="studio-axes-note"
      >
        {tx("Where its parent stands is not known: set its place in the Inspector")}
      </span>
    );
  const place = placeNow();
  if (!matrix || !place) return null;
  const { width, height } = placed;
  const ways = handleAxes();
  const drawn = arrowsOf(matrix, place, width, height, ways);
  const middle = project(matrix, place, width, height);
  if (!drawn || !middle) return null;
  const at = (p: Vec3) => project(matrix, p, width, height);

  /** The squares of the three planes, where each is open enough on the picture to be pulled at. */
  const squares = PLANES.flatMap(([plane, a, b, across]) => {
    const corners = (
      [
        [NEAR, NEAR],
        [FAR, NEAR],
        [FAR, FAR],
        [NEAR, FAR],
      ] as const
    ).map(([u, v]) => at(plus(plus(place, ways[a], u * drawn.length), ways[b], v * drawn.length)));
    if (corners.some((c) => c === null)) return [];
    const c = corners as Px[];
    const area = Math.abs(
      (c[1]![0] - c[0]![0]) * (c[3]![1] - c[0]![1]) - (c[1]![1] - c[0]![1]) * (c[3]![0] - c[0]![0]),
    );
    return area < SMALLEST ? [] : [{ plane, across, normal: cross(ways[a], ways[b]), corners: c }];
  });

  const rayOf = (e: { clientX: number; clientY: number }, m: readonly number[]) => {
    const rect = svg.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return null;
    const [px, py] = [((e.clientX - rect.left) / rect.width) * width, ((e.clientY - rect.top) / rect.height) * height];
    return rayAt(m, px, py, width, height);
  };
  const down = (handle: Axis | Plane | "view", way: Vec3 | null) => (e: PointerEvent<SVGGElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const ray = rayOf(e, matrix);
    if (!ray) return;
    // An arrow is pulled along its way; a square across its plane; the ring across the screen.
    const along = handle === "x" || handle === "y" || handle === "z";
    const dir = way ?? ray.dir;
    const t0 = along ? alongAxis(ray, place, dir) : 0;
    const hit = along ? null : onPlane(ray, place, dir);
    if (t0 === null || (!along && !hit)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    held.current = {
      at: e.currentTarget,
      handle,
      origin: place,
      matrix,
      dir,
      t0,
      hit,
      x: e.clientX,
      y: e.clientY,
      moved: false,
      begun: false,
    };
    // The rest of the drag is followed wherever it goes and let go wherever it is let go: a
    // release off the arrow (past its end, or where nothing holds the pointer for it) still
    // ends the pull, kept, so the scene is written once.
    const stop = () => {
      window.removeEventListener("pointermove", follow, true);
      window.removeEventListener("pointerup", done, true);
      window.removeEventListener("pointercancel", dropped, true);
    };
    const follow = (ev: globalThis.PointerEvent) => (held.current ? move(ev) : stop());
    const done = (ev: globalThis.PointerEvent) => {
      stop();
      up(true, ev);
    };
    const dropped = (ev: globalThis.PointerEvent) => {
      stop();
      up(false, ev);
    };
    window.addEventListener("pointermove", follow, true);
    window.addEventListener("pointerup", done, true);
    window.addEventListener("pointercancel", dropped, true);
  };
  const move = (e: globalThis.PointerEvent) => {
    const h = held.current;
    if (!h) return;
    // Dropped meanwhile (Escape): the rest of this drag moves nothing.
    if (h.moved && h.begun && useAxes.getState().pulling === null) {
      held.current = null;
      return;
    }
    if (!h.moved) {
      if (Math.hypot(e.clientX - h.x, e.clientY - h.y) < SLOP) return;
      h.moved = true;
      onDrag();
      void executeAction("studio.axis.begin", { axis: h.handle }).then(() => (h.begun = true));
    }
    // Measured on the handle as it lay when the press began, so the thing's own moving does not feed back.
    const ray = rayOf(e, h.matrix);
    if (!ray) return;
    if (h.hit) {
      const now = onPlane(ray, h.origin, h.dir);
      if (now) void executeAction("studio.axis.to", { by: [now[0] - h.hit[0], now[1] - h.hit[1], now[2] - h.hit[2]] });
      return;
    }
    const t = alongAxis(ray, h.origin, h.dir);
    if (t !== null) void executeAction("studio.axis.to", { by: t - h.t0 });
  };
  const up = (keep: boolean, e: globalThis.PointerEvent) => {
    const h = held.current;
    if (!h) return;
    held.current = null;
    if (h.at.hasPointerCapture(e.pointerId)) h.at.releasePointerCapture(e.pointerId);
    if (h.moved) void executeAction("studio.axis.end", { keep });
  };
  const hand = (handle: Axis | Plane | "view", way: Vec3 | null) => ({
    onPointerDown: down(handle, way),
    onClick: (e: { stopPropagation: () => void }) => e.stopPropagation(),
  });
  const state = (handle: Axis | Plane | "view") => ({
    "data-pulling": pulling === handle || undefined,
    // While one is pulled the others step back.
    "data-faded": pulling !== null && pulling !== handle ? "" : undefined,
  });

  // While it is pulled: the ground ruled round it, a line down to the ground when it is above
  // it, and how far it has gone from where the pull began.
  const ground = (): string => {
    const [cx, cz] = [place[0], place[2]];
    let d = "";
    for (let k = Math.ceil((-ROUND + (cx % EACH)) / EACH); k * EACH <= ROUND; k++) {
      const off = k * EACH - (cx % EACH);
      const half = Math.sqrt(Math.max(0, ROUND * ROUND - off * off));
      d += pathOf(
        matrix,
        [
          [cx + off, 0, cz - half],
          [cx + off, 0, cz + half],
        ],
        false,
        width,
        height,
      );
    }
    for (let k = Math.ceil((-ROUND + (cz % EACH)) / EACH); k * EACH <= ROUND; k++) {
      const off = k * EACH - (cz % EACH);
      const half = Math.sqrt(Math.max(0, ROUND * ROUND - off * off));
      d += pathOf(
        matrix,
        [
          [cx - half, 0, cz + off],
          [cx + half, 0, cz + off],
        ],
        false,
        width,
        height,
      );
    }
    return d;
  };
  const foot = place[1] > 0.03 ? at([place[0], 0, place[2]]) : null;

  return (
    <>
      <svg
        ref={svg}
        className={clsx(styles.bodies, styles.axes)}
        style={{ left: placed.left, top: placed.top, width, height }}
        viewBox={`0 0 ${width} ${height}`}
        data-testid="studio-axes"
        data-over-picture=""
      >
        {pulling !== null && (
          <g className={styles.axesGround} data-testid="studio-axes-ground">
            <path d={ground()} />
            {foot && (
              <path
                className={styles.axesDrop}
                d={`M${f(middle[0])} ${f(middle[1])}L${f(foot[0])} ${f(foot[1])}M${f(foot[0] - 4)} ${f(foot[1])}h8M${f(foot[0])} ${f(foot[1] - 4)}v8`}
              />
            )}
          </g>
        )}
        {squares.map(({ plane, across, normal, corners }) => (
          <g
            key={plane}
            className={clsx(styles.axis, styles.axisPlane)}
            data-ink={across}
            data-plane={plane}
            {...state(plane)}
            {...hand(plane, normal)}
          >
            <title>
              {tx(
                plane === "xy" ? "Move across x and y" : plane === "xz" ? "Move across x and z" : "Move across y and z",
              )}
            </title>
            <path d={`M${corners.map((c) => `${f(c[0])} ${f(c[1])}`).join("L")}z`} />
          </g>
        ))}
        {drawn.arrows.map((arrow) => {
          const { axis, from, to } = arrow;
          if (!arrow.pulls) return null;
          const { shaft, head } = shapeOf(arrow);
          return (
            <g
              key={axis}
              className={styles.axis}
              data-axis={axis}
              data-from={`${f(from[0])} ${f(from[1])}`}
              data-to={`${f(to[0])} ${f(to[1])}`}
              data-hover={hover === axis || undefined}
              data-picked={picked === axis || undefined}
              {...state(axis)}
              {...hand(axis, ways[axis])}
              onPointerEnter={() => useAxes.setState({ hover: axis })}
              onPointerLeave={() => useAxes.getState().hover === axis && useAxes.setState({ hover: null })}
            >
              <title>{tx(axis === "x" ? "Move along x" : axis === "y" ? "Move along y" : "Move along z")}</title>
              <path className={styles.axisHit} d={`M${f(from[0])} ${f(from[1])}L${f(to[0])} ${f(to[1])}`} />
              <path className={styles.axisLine} d={shaft} />
              <path className={styles.axisHead} d={head} />
            </g>
          );
        })}
        <g
          className={clsx(styles.axis, styles.axisMiddle)}
          data-handle="view"
          {...state("view")}
          {...hand("view", null)}
        >
          <title>{tx("Move across the screen")}</title>
          <circle className={styles.axisHit} cx={f(middle[0])} cy={f(middle[1])} r={RING + 3} />
          <circle className={styles.axisLine} cx={f(middle[0])} cy={f(middle[1])} r={RING} />
        </g>
      </svg>
    </>
  );
}
