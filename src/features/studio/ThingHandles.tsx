import { useRef, type CSSProperties, type PointerEvent, type RefObject } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { grownBy, useTool } from "./handles";
import { spaceHeld } from "./lens";
import styles from "./Surface.module.css";

interface Spot {
  left: number;
  top: number;
  width: number;
  height: number;
}

type Grip = { kind: "move"; along?: "x" | "y" } | { kind: "scale"; sx: number; sy: number } | { kind: "rotate" };

/** A press becomes a drag once the pointer has gone this far. */
const SLOP = 3;

const CORNERS: [sx: number, sy: number][] = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
];
/** The middles of the sides: each sizes the thing one way only. */
const SIDES: [sx: number, sy: number][] = [
  [0, -1],
  [-1, 0],
  [1, 0],
  [0, 1],
];

const where = (sx: number, sy: number) => `${sx < 0 ? "w" : sx > 0 ? "e" : ""}${sy < 0 ? "n" : sy > 0 ? "s" : ""}`;

/**
 * The picked thing in the hand. Its corners are marked whatever the tool. With Move its
 * body is dragged to another place, and its arrows move it one way only; with Turn the
 * knob on a ring round it turns it; with Size its corners size it, and the middles of its
 * sides one way only; with Select nothing is moved, and a drag over it draws a band.
 * Everything picked changes with it. `spot` is the box the engine draws it in, which
 * stands upright around a turned thing.
 */
export function Handles({
  spot,
  frame,
  size,
  turn,
  onDrag,
  onPress,
}: {
  spot: Spot;
  frame: RefObject<HTMLDivElement | null>;
  /** The picture's own size, in the game's pixels. */
  size: { width: number; height: number };
  /** Its Rotation, in degrees anticlockwise; null for a thing with none to turn. */
  turn: number | null;
  /** A drag began: the click that ends it is not a pick. */
  onDrag: () => void;
  /** A press on the thing, before it is known to be a drag. */
  onPress: () => void;
}) {
  const tx = useTx();
  const tool = useTool((s) => s.tool);
  const following = useTool((s) => s.following);
  const held = useRef<{ grip: Grip; x: number; y: number; moved: boolean; angle: number; turned: number } | null>(null);

  /** The middle of the thing and half its size, on the screen. */
  const place = () => {
    const rect = frame.current?.getBoundingClientRect();
    if (!rect) return null;
    const [hw, hh] = [((spot.width / 100) * rect.width) / 2, ((spot.height / 100) * rect.height) / 2];
    return {
      rect,
      cx: rect.left + (spot.left / 100) * rect.width + hw,
      cy: rect.top + (spot.top / 100) * rect.height + hh,
      hw,
      hh,
    };
  };
  const down = (grip: Grip) => (e: PointerEvent<HTMLElement>) => {
    // The middle button and Space move the view, not the thing.
    if (e.button !== 0 || spaceHeld() || e.shiftKey) return;
    const at = place();
    if (!at) return;
    e.stopPropagation();
    onPress();
    e.currentTarget.setPointerCapture(e.pointerId);
    held.current = {
      grip,
      x: e.clientX,
      y: e.clientY,
      moved: false,
      angle: Math.atan2(e.clientY - at.cy, e.clientX - at.cx),
      turned: 0,
    };
  };
  const move = (e: PointerEvent<HTMLElement>) => {
    const h = held.current;
    const at = place();
    if (!h || !at) return;
    const [dx, dy] = [e.clientX - h.x, e.clientY - h.y];
    if (!h.moved) {
      if (Math.hypot(dx, dy) < SLOP) return;
      h.moved = true;
      onDrag();
      void executeAction("studio.change.begin", { tool: h.grip.kind });
    }
    if (h.grip.kind === "move") {
      // An arrow keeps the move on its way; Shift keeps it on the way it mostly goes along.
      const along = h.grip.along ?? (e.shiftKey ? (Math.abs(dx) >= Math.abs(dy) ? "x" : "y") : null);
      void executeAction("studio.change.to", {
        kind: "move",
        dx: along === "y" ? 0 : (dx * size.width) / at.rect.width,
        dy: along === "x" ? 0 : (-dy * size.height) / at.rect.height,
      });
    } else if (h.grip.kind === "scale") {
      // A turned thing is sized along its own sides, not the screen's.
      let { fx, fy } = grownBy([h.grip.sx * at.hw, h.grip.sy * at.hh], [dx, dy], turn ?? 0);
      // Shift keeps the shape.
      if (e.shiftKey) fx = fy = Math.max(fx, fy);
      void executeAction("studio.change.to", { kind: "scale", fx, fy });
    } else {
      // Summed a little at a time, so going round past half a turn does not jump to the other way.
      const now = Math.atan2(e.clientY - at.cy, e.clientX - at.cx);
      let more = now - h.angle;
      if (more > Math.PI) more -= 2 * Math.PI;
      if (more < -Math.PI) more += 2 * Math.PI;
      h.angle = now;
      h.turned += more;
      // The screen's y runs down and the engine turns anticlockwise.
      void executeAction("studio.change.to", {
        kind: "rotate",
        degrees: (-h.turned * 180) / Math.PI,
        fine: e.shiftKey,
      });
    }
  };
  const up = (keep: boolean) => (e: PointerEvent<HTMLElement>) => {
    const h = held.current;
    if (!h) return;
    held.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
    if (h.moved) void executeAction("studio.change.end", { keep });
  };
  const hand = (grip: Grip) => ({
    onPointerDown: down(grip),
    onPointerMove: move,
    onPointerUp: up(true),
    onPointerCancel: up(false),
  });
  // With Select a press goes through to the picture: it picks, and a drag draws a band. With
  // Why? it goes through too: the picture asks what is drawn there; with Pan it moves the view.
  const body =
    tool === "select" || tool === "why" || tool === "measure" || tool === "pan" ? {} : hand({ kind: "move" });
  // The knob stands on the ring at the thing's angle (anticlockwise; the screen's y runs down).
  const angle = ((turn ?? 0) * Math.PI) / 180;
  const ring = { ["--cos" as string]: Math.cos(angle), ["--sin" as string]: Math.sin(angle) } as CSSProperties;
  return (
    <span
      className={styles.grip}
      data-grip=""
      data-tool={tool}
      data-following={following ?? undefined}
      style={{
        left: `${spot.left}%`,
        top: `${spot.top}%`,
        width: `${spot.width}%`,
        height: `${spot.height}%`,
      }}
      {...body}
    >
      {CORNERS.map(([sx, sy]) =>
        tool === "scale" ? (
          <span
            key={`${sx}${sy}`}
            className={styles.corner}
            data-corner={where(sx, sy)}
            title={tx("Size")}
            {...hand({ kind: "scale", sx, sy })}
          />
        ) : (
          <span key={`${sx}${sy}`} className={styles.corner} data-corner={where(sx, sy)} data-mark="" />
        ),
      )}
      {tool === "scale" &&
        SIDES.map(([sx, sy]) => (
          <span
            key={`${sx}${sy}`}
            className={styles.edge}
            data-edge={where(sx, sy)}
            title={tx("Size")}
            {...hand({ kind: "scale", sx, sy })}
          />
        ))}
      {tool === "move" && (
        <>
          <span className={styles.arrowX} title={tx("Move")} {...hand({ kind: "move", along: "x" })} />
          <span className={styles.arrowY} title={tx("Move")} {...hand({ kind: "move", along: "y" })} />
          <span className={styles.middle} />
        </>
      )}
      {tool === "rotate" && turn !== null && (
        <>
          <span className={styles.ring} />
          <span className={styles.stem} style={{ transform: `rotate(${-(turn ?? 0)}deg)` }} />
          <span className={styles.knob} style={ring} title={tx("Turn")} {...hand({ kind: "rotate" })} />
        </>
      )}
    </span>
  );
}
