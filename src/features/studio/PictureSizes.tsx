/**
 * The handles the picked thing of a 3D game is sized by, over its picture, while Size is in
 * hand: a line from its place along each of its OWN three axes (as it is turned in the world),
 * with a box at the tip, in the inks the arrows have, each with its letter; and a box at its
 * place, the middle. A pull at a handle scales the thing along that axis of its own, by how far
 * along the handle the pointer has gone (the handle's whole length doubles it); a pull at the
 * middle, to the right or up, scales all three by the same share. Escape puts the scale back.
 * A handle that points at the camera is there, faint, cannot be pulled at and says so.
 */
import { useEffect, useRef, type PointerEvent, type RefObject } from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import kit from "@/ui/kit/Kit.module.css";
import { alongAxis, arrowsOf, rayAt, REACH, type Arrow, type Axis } from "./axis3d";
import { axesOf } from "./frames3d";
import { useTool } from "./handles";
import { useHandlesOn } from "./handlesOn";
import { useAxes, whyNoArrows, worldFrame } from "./move3d";
import { useShownMatrix } from "./PictureCars";
import { project, type Vec3 } from "./project3d";
import { usePlaced } from "./Rulers";
import { is3D } from "./space";
import { useStudio } from "./store";
import styles from "./Eye.module.css";

/** A press becomes a pull once the pointer has gone this far. */
const SLOP = 3;
/** Half a tip's box and half the middle's, in the picture's pixels; where a handle's line begins and ends, as shares of an arrow's length. */
const TIP = 4.5;
const MIDDLE = 5;
const FROM = 0.12;
const TO = 0.85;

const f = (n: number) => +n.toFixed(2);

interface Held {
  axis: Axis | "all";
  /** For a handle: the thing's place, its axis, the camera, how long the handle is and where on it the press was. */
  origin: Vec3;
  dir: Vec3;
  matrix: readonly number[];
  length: number;
  t0: number;
  x: number;
  y: number;
  moved: boolean;
  begun: boolean;
}

/** The scale handles, there only while they stand on the picture (`handlesOn.ts`). */
export function PictureSizes(props: Parameters<typeof SizesOn>[0]) {
  return useHandlesOn("scale") ? <SizesOn {...props} /> : null;
}

function SizesOn({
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
  // Read with the values, and with the parent's place: the handles stand where the engine says the thing is.
  const values = useStudio((s) => s.values);
  const matrix = useShownMatrix();
  const placed = usePlaced(stage, pic);
  const { hover, picked, pulling } = useAxes();
  const svg = useRef<SVGSVGElement>(null);
  const held = useRef<Held | null>(null);
  const on = solid && tool === "scale" && selection !== null && !several && !playing;

  // Escape puts the scale back, whatever has the keys.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const h = held.current;
      if (e.key !== "Escape" || !h) return;
      e.preventDefault();
      e.stopPropagation();
      held.current = null;
      if (h.moved) void executeAction("studio.size.end", { keep: false });
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);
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
  const frame = worldFrame();
  if (!matrix || !frame) return null;
  const { width, height } = placed;
  const own = axesOf(frame.turn);
  const drawn = arrowsOf(matrix, frame.at, width, height, own);
  if (!drawn) return null;
  const middle = drawn.arrows[0]?.from;

  /** How far along a handle the pointer is now; null where the handle runs at the camera. */
  const along = (e: PointerEvent, origin: Vec3, m: readonly number[], dir: Vec3): number | null => {
    const rect = svg.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return null;
    const [px, py] = [((e.clientX - rect.left) / rect.width) * width, ((e.clientY - rect.top) / rect.height) * height];
    const ray = rayAt(m, px, py, width, height);
    return ray && alongAxis(ray, origin, dir);
  };
  const down = (axis: Axis | "all", pulls: boolean) => (e: PointerEvent<SVGGElement>) => {
    if (e.button !== 0 || !pulls) return;
    e.stopPropagation();
    const dir = axis === "all" ? own.x : own[axis];
    const t0 = axis === "all" ? 0 : along(e, frame.at, matrix, dir);
    if (t0 === null) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    held.current = {
      axis,
      origin: frame.at,
      dir,
      matrix,
      length: drawn.length * TO,
      t0,
      x: e.clientX,
      y: e.clientY,
      moved: false,
      begun: false,
    };
  };
  const move = (e: PointerEvent<SVGGElement>) => {
    const h = held.current;
    if (!h) return;
    // Dropped meanwhile (Escape): the rest of this drag sizes nothing.
    if (h.moved && h.begun && useAxes.getState().pulling === null) {
      held.current = null;
      return;
    }
    if (!h.moved) {
      if (Math.hypot(e.clientX - h.x, e.clientY - h.y) < SLOP) return;
      h.moved = true;
      onDrag();
      void executeAction("studio.size.begin", { axis: h.axis }).then(() => (h.begun = true));
    }
    if (h.axis === "all") {
      // To the right or up it grows, the longest handle's length on the picture doubling it.
      const rect = svg.current?.getBoundingClientRect();
      const per = rect?.width ? width / rect.width : 1;
      const by = (e.clientX - h.x - (e.clientY - h.y)) * per;
      void executeAction("studio.size.to", { factor: 1 + by / (REACH * TO) });
      return;
    }
    // Measured on the handle as it lay when the press began, so the thing's own growing does not feed back.
    const t = along(e, h.origin, h.matrix, h.dir);
    if (t !== null) void executeAction("studio.size.to", { factor: 1 + (t - h.t0) / h.length });
  };
  const up = (keep: boolean) => (e: PointerEvent<SVGGElement>) => {
    const h = held.current;
    if (!h) return;
    held.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (h.moved) void executeAction("studio.size.end", { keep });
  };
  const box = ([x, y]: readonly [number, number], half: number) => ({
    x: f(x - half),
    y: f(y - half),
    width: half * 2,
    height: half * 2,
  });

  return (
    <svg
      ref={svg}
      className={clsx(styles.bodies, styles.axes)}
      style={{ left: placed.left, top: placed.top, width, height }}
      viewBox={`0 0 ${width} ${height}`}
      data-testid="studio-sizes"
      data-over-picture=""
    >
      {drawn.arrows.map((arrow: Arrow) => {
        const { axis } = arrow;
        // Where the world has that share of the handle: not a share of its line on the picture, which
        // a camera that looks along it would put elsewhere.
        const part = (share: number): [number, number] => {
          const way = own[axis];
          const p = project(
            matrix,
            [
              frame.at[0] + way[0] * drawn.length * share,
              frame.at[1] + way[1] * drawn.length * share,
              frame.at[2] + way[2] * drawn.length * share,
            ],
            width,
            height,
          );
          return (
            p ?? [
              arrow.from[0] + (arrow.to[0] - arrow.from[0]) * share,
              arrow.from[1] + (arrow.to[1] - arrow.from[1]) * share,
            ]
          );
        };
        const [from, to] = [part(FROM), part(TO)];
        const title = arrow.pulls
          ? tx(axis === "x" ? "Size along its x" : axis === "y" ? "Size along its y" : "Size along its z")
          : tx("This handle points at the camera: it cannot be pulled at from here");
        return (
          <g
            key={axis}
            className={styles.axis}
            data-axis={axis}
            data-from={`${f(arrow.from[0])} ${f(arrow.from[1])}`}
            data-to={`${f(to[0])} ${f(to[1])}`}
            data-off={arrow.pulls ? undefined : ""}
            data-hover={hover === axis || undefined}
            data-picked={picked === axis || undefined}
            data-pulling={pulling === axis || pulling === "all" || undefined}
            data-faded={pulling !== null && pulling !== axis && pulling !== "all" ? "" : undefined}
            onPointerDown={down(axis, arrow.pulls)}
            onPointerMove={move}
            onPointerUp={up(true)}
            onPointerCancel={up(false)}
            onPointerEnter={() => arrow.pulls && useAxes.setState({ hover: axis })}
            onPointerLeave={() => useAxes.getState().hover === axis && useAxes.setState({ hover: null })}
            onClick={(e) => e.stopPropagation()}
          >
            <title>{title}</title>
            <line className={styles.axisHit} x1={f(from[0])} y1={f(from[1])} x2={f(to[0])} y2={f(to[1])} />
            <line className={styles.axisLine} x1={f(from[0])} y1={f(from[1])} x2={f(to[0])} y2={f(to[1])} />
            <rect className={styles.axisHead} {...box(to, TIP)} data-tip="" />
          </g>
        );
      })}
      {middle && (
        <g
          className={clsx(styles.axis, styles.sizeAll)}
          data-axis="all"
          data-pulling={pulling === "all" || undefined}
          onPointerDown={down("all", true)}
          onPointerMove={move}
          onPointerUp={up(true)}
          onPointerCancel={up(false)}
          onClick={(e) => e.stopPropagation()}
        >
          <title>{tx("Size all three together")}</title>
          <rect className={styles.axisHit} {...box(middle, MIDDLE + 3)} />
          <rect className={styles.axisHead} {...box(middle, MIDDLE)} data-middle="" />
        </g>
      )}
    </svg>
  );
}
