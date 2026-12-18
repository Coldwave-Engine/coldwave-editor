/**
 * The three rings the picked thing of a 3D game is turned by, over its picture, while Turn is
 * in hand: a circle of the world about each of its axes, round the thing's place, where the
 * camera's own matrix puts it, in the inks the arrows have, each with its letter, the half
 * behind the thing fainter. A pull round one turns the thing about that axis of the world by
 * the angle the pointer sweeps round the ring's middle; Escape turns it back. The rings stand
 * where the engine says the thing is. A ring seen edge on is a line no angle is swept round:
 * it is faint, is not pulled at, and says so.
 */
import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import kit from "@/ui/kit/Kit.module.css";
import { arrowsOf, REACH, ringsOf, type Axis, type Ring } from "./axis3d";
import { useTool } from "./handles";
import { useHandlesOn } from "./handlesOn";
import { placeNow, useAxes, whyNoArrows, handleAxes } from "./move3d";
import { useShownMatrix } from "./PictureCars";
import { pathOf, project } from "./project3d";
import { usePlaced } from "./Rulers";
import { is3D } from "./space";
import { useStudio } from "./store";
import styles from "./Eye.module.css";

/** A press becomes a pull once the pointer has gone this far. */
const SLOP = 3;
/** A ring is this much of an arrow's length across, so the two are one size on the picture. */
const SHARE = 0.82;

const f = (n: number) => +n.toFixed(2);

interface Held {
  axis: Axis;
  /** The ring's middle in the window, and which way a turn goes round it there. */
  cx: number;
  cy: number;
  way: 1 | -1;
  /** The pointer's angle round the middle when last seen, and how far it has gone in all. */
  angle: number;
  /** The angle on the screen the press was at. */
  from: number;
  turned: number;
  x: number;
  y: number;
  moved: boolean;
  begun: boolean;
}

/** The stretches of a ring that are in front of the thing, or behind it, each a line of the world. */
function halves(ring: Ring, back: boolean) {
  const runs: (typeof ring.points)[] = [];
  let run: typeof ring.points = [];
  ring.points.forEach((point, i) => {
    if (ring.back[i] === back) run.push(point);
    else if (run.length) {
      // A stretch ends at the first point of the other half, so the two meet.
      runs.push([...run, point]);
      run = [];
    }
  });
  if (run.length > 1) runs.push(run);
  return runs;
}

/** The rotate handles, there only while they stand on the picture (`handlesOn.ts`). */
export function PictureRings(props: Parameters<typeof RingsOn>[0]) {
  return useHandlesOn("rotate") ? <RingsOn {...props} /> : null;
}

function RingsOn({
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
  const values = useStudio((s) => s.values);
  const matrix = useShownMatrix();
  const placed = usePlaced(stage, pic);
  // With the values and the parent read again, the rings stand where the engine says the thing is.
  const { hover, picked, pulling } = useAxes();
  const svg = useRef<SVGSVGElement>(null);
  const held = useRef<Held | null>(null);
  // A turn under way, for its two spokes: the angle on the screen it began at, and how far round it has gone.
  const [spoke, setSpoke] = useState<{ from: number; turned: number } | null>(null);
  const on = solid && tool === "rotate" && selection !== null && !several && !playing;

  // Escape turns the thing back, whatever has the keys.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const h = held.current;
      if (e.key !== "Escape" || !h) return;
      e.preventDefault();
      e.stopPropagation();
      held.current = null;
      setSpoke(null);
      if (h.moved) void executeAction("studio.ring.end", { keep: false });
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
  const place = placeNow();
  if (!matrix || !place) return null;
  const { width, height } = placed;
  const reach = arrowsOf(matrix, place, width, height);
  // About the world's axes, or the thing's own with the axes tool pressed.
  const rings = reach && ringsOf(matrix, place, reach.length * SHARE, width, height, handleAxes());
  const centre = project(matrix, place, width, height);
  if (!rings || !centre) return null;
  const spokes = pulling !== null ? spoke : null;

  const down = (ring: Ring) => (e: PointerEvent<SVGGElement>) => {
    if (e.button !== 0 || !ring.pulls) return;
    e.stopPropagation();
    const rect = svg.current?.getBoundingClientRect();
    if (!rect || !rect.width) return;
    const [cx, cy] = [
      rect.left + (ring.middle[0] / width) * rect.width,
      rect.top + (ring.middle[1] / height) * rect.height,
    ];
    e.currentTarget.setPointerCapture(e.pointerId);
    held.current = {
      axis: ring.axis,
      cx,
      cy,
      way: ring.way,
      angle: Math.atan2(e.clientY - cy, e.clientX - cx),
      from: Math.atan2(e.clientY - cy, e.clientX - cx),
      turned: 0,
      x: e.clientX,
      y: e.clientY,
      moved: false,
      begun: false,
    };
  };
  const move = (e: PointerEvent<SVGGElement>) => {
    const h = held.current;
    if (!h) return;
    // Dropped meanwhile (Escape): the rest of this drag turns nothing.
    if (h.moved && h.begun && useAxes.getState().pulling === null) {
      held.current = null;
      return;
    }
    if (!h.moved) {
      if (Math.hypot(e.clientX - h.x, e.clientY - h.y) < SLOP) return;
      h.moved = true;
      onDrag();
      void executeAction("studio.ring.begin", { axis: h.axis }).then(() => (h.begun = true));
    }
    // Summed a little at a time, so going round past half a turn does not jump to the other way.
    const now = Math.atan2(e.clientY - h.cy, e.clientX - h.cx);
    let more = now - h.angle;
    if (more > Math.PI) more -= 2 * Math.PI;
    if (more < -Math.PI) more += 2 * Math.PI;
    h.angle = now;
    h.turned += more;
    setSpoke({ from: h.from, turned: h.turned });
    void executeAction("studio.ring.to", { degrees: (h.way * h.turned * 180) / Math.PI });
  };
  const up = (keep: boolean) => (e: PointerEvent<SVGGElement>) => {
    const h = held.current;
    if (!h) return;
    held.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setSpoke(null);
    if (h.moved) void executeAction("studio.ring.end", { keep });
  };
  const path = (ring: Ring, back: boolean) =>
    halves(ring, back)
      .map((run) => pathOf(matrix, run, false, width, height))
      .join("");

  return (
    <svg
      ref={svg}
      className={clsx(styles.bodies, styles.axes)}
      style={{ left: placed.left, top: placed.top, width, height }}
      viewBox={`0 0 ${width} ${height}`}
      data-testid="studio-rings"
      data-over-picture=""
    >
      {rings.map((ring) => {
        const { axis } = ring;
        const title = ring.pulls
          ? tx(axis === "x" ? "Turn about x" : axis === "y" ? "Turn about y" : "Turn about z")
          : tx("This ring is seen edge on: it cannot be pulled round from here");
        return (
          <g
            key={axis}
            className={clsx(styles.axis, styles.ring)}
            data-axis={axis}
            data-middle={`${f(ring.middle[0])} ${f(ring.middle[1])}`}
            data-way={ring.way}
            data-off={ring.pulls ? undefined : ""}
            data-hover={hover === axis || undefined}
            data-picked={picked === axis || undefined}
            data-pulling={pulling === axis || undefined}
            data-faded={pulling !== null && pulling !== axis ? "" : undefined}
            onPointerDown={down(ring)}
            onPointerMove={move}
            onPointerUp={up(true)}
            onPointerCancel={up(false)}
            onPointerEnter={() => ring.pulls && useAxes.setState({ hover: axis })}
            onPointerLeave={() => useAxes.getState().hover === axis && useAxes.setState({ hover: null })}
            onClick={(e) => e.stopPropagation()}
          >
            <title>{title}</title>
            <path className={styles.axisHit} d={pathOf(matrix, ring.points, false, width, height)} />
            <path className={clsx(styles.axisLine, styles.ringBack)} d={path(ring, true)} data-back="" />
            <path className={styles.axisLine} d={path(ring, false)} data-front="" />
          </g>
        );
      })}
      {/* A turn under way: a spoke where it began and one where it is now. */}
      {spokes &&
        [spokes.from, spokes.from + spokes.turned].map((a, i) => (
          <line
            key={i}
            className={styles.ringSpoke}
            x1={f(centre[0])}
            y1={f(centre[1])}
            x2={f(centre[0] + Math.cos(a) * REACH * SHARE)}
            y2={f(centre[1] + Math.sin(a) * REACH * SHARE)}
          />
        ))}
      <circle className={styles.ringMiddle} cx={f(centre[0])} cy={f(centre[1])} r={2.5} data-middle="" />
    </svg>
  );
}
