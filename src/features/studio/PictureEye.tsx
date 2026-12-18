/**
 * What a 3D game's picture carries of the eye it is drawn from. In the pane's bottom right
 * corner the three axes of the world as that eye sees them, X, Y and Z in their inks, the ones
 * that point away fainter: from the camera's own matrix. And, with an engine that draws from
 * an eye of the editor's own (r188 on), the hands that move that eye: with Orbit a drag goes
 * round the picked thing, or round what is in the picture's middle; with Pan a drag moves the eye
 * across what it sees; with either the wheel takes it nearer or further. The picture, its
 * picks, its boxes and everything drawn over it are then that eye's, by the engine's own
 * answers: the game and its own camera are not touched.
 */
import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { useTx } from "@/platform/i18n";
import { useTool } from "./handles";
import { placeNow } from "./move3d";
import { dolly, fitPane, holdSize, middleOf, orbit, pan, pivotOf, seeing, triadOf, useOwnEye } from "./ownEye";
import { lastShown, onShown } from "./frames";
import type { Vec3 } from "./project3d";
import { usePlaced } from "./Rulers";
import { useTrial } from "./trial";
import { is3D } from "./space";
import { useStudio } from "./store";
import styles from "./Eye.module.css";

/** The triad's box, its arms and how far out its letters stand, in pixels: the frame's. */
const BOX = 60;
const ARM = 18;
const LETTER = 27;
/** Degrees round for a pixel dragged. */
const TURN = 0.4;
/** How much nearer or further a wheel's step takes the eye: as the picture's own zoom counts it. */
const DOLLY = 0.0025;
const f = (n: number) => +n.toFixed(1);

/**
 * The whole pane, edge to edge: what an eye's picture fills, as the depth frame's does (the
 * stage keeps no band round a picture drawn from an eye of the editor's own).
 */
const roomOf = (stage: HTMLElement) => ({ width: stage.clientWidth, height: stage.clientHeight });

/**
 * The world's axes as the shown picture's camera sees them, followed as they are drawn (to a
 * thousandth of an arm): a camera that moves without turning (one that follows a player) draws
 * them the same, and the eye is not drawn again with each of its pictures.
 */
function useShownTriad(width: number, height: number) {
  const [drawn, setDrawn] = useState<ReturnType<typeof triadOf>>(null);
  useEffect(() => {
    const follow = (matrix: readonly number[] | null) => {
      const triad = matrix && width && height ? triadOf(matrix, width, height) : null;
      // The same as drawn when no arm is a thousandth of its length elsewhere.
      const near = (was: NonNullable<typeof triad>, now: NonNullable<typeof triad>) =>
        was.every((a, i) => ["x", "y", "z"].every((k) => Math.abs(a[k as "x"] - now[i]![k as "x"]) < 1e-3));
      setDrawn((was) => (was && triad && near(was, triad) ? was : triad));
    };
    follow(lastShown()?.matrix ?? null);
    return onShown((shown) => follow(shown.matrix));
  }, [width, height]);
  return drawn;
}

export function PictureEye({
  stage,
  pic,
}: {
  stage: RefObject<HTMLDivElement | null>;
  pic: RefObject<HTMLDivElement | null>;
}) {
  const tx = useTx();
  const solid = useStudio((s) => is3D(s.components));
  const playing = useStudio((s) => s.playing);
  const placed = usePlaced(stage, pic);
  const triad = useShownTriad(placed?.width ?? 0, placed?.height ?? 0);
  const has = useOwnEye((s) => s.has === true);
  const hand = useTool((s) => (s.tool === "orbit" || s.tool === "pan" ? s.tool : null));
  // Compared, both sides are the game camera's: Orbit and Pan wait until Compare is off.
  const comparing = useTrial((s) => s.comparing);
  const moving = solid && has && !playing && !comparing ? hand : null;
  const layer = useRef<HTMLDivElement>(null);
  /** The press: where the hand was last, and the point gone round; `waiting` until the engine says what is in the middle. */
  const held = useRef<{ x: number; y: number; pivot: Vec3; waiting: boolean } | null>(null);
  const tall = placed?.height ?? 0;
  // The pane's room, followed: an eye's picture is drawn at it, and so fills the pane.
  useEffect(() => {
    const at = stage.current;
    if (!at || !solid || !has) return;
    const measure = () => fitPane(roomOf(at));
    measure();
    const watcher = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    watcher?.observe(at);
    return () => watcher?.disconnect();
  }, [stage, solid, has]);
  // The wheel over the picture, with Orbit or Pan in hand: nearer or further, not the picture's own zoom.
  useEffect(() => {
    const el = layer.current;
    if (!el || !moving) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const factor = Math.exp(e.deltaY * DOLLY);
      // Nearer the picked thing, else what is in the picture's middle.
      void (async () => {
        const pivot = placeNow() ?? (await middleOf()) ?? pivotOf();
        if (pivot) void dolly(pivot, factor);
      })();
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [moving, tall]);
  if (!solid || !placed || !triad) return null;

  const down = (e: PointerEvent<HTMLDivElement>) => {
    const pivot = pivotOf();
    if (e.button !== 0 || !pivot) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    // With nothing picked, round what is in the picture's middle, once the engine says what that
    // is: the hand's way until then is kept, and goes round it.
    const waiting = !placeNow();
    held.current = { x: e.clientX, y: e.clientY, pivot, waiting };
    if (waiting)
      void middleOf().then((middle) => {
        if (held.current) held.current = { ...held.current, pivot: middle ?? held.current.pivot, waiting: false };
      });
    // One picture size from the press to its letting go.
    holdSize(true);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const h = held.current;
    if (!h || h.waiting) return;
    const [dx, dy] = [e.clientX - h.x, e.clientY - h.y];
    if (!dx && !dy) return;
    held.current = { ...h, x: e.clientX, y: e.clientY };
    if (moving === "pan") {
      // A pixel of the picture is this much of the world at the point's depth: what was under the hand stays under it.
      const from = seeing();
      if (!from) return;
      const far = Math.hypot(h.pivot[0] - from.at[0], h.pivot[1] - from.at[1], h.pivot[2] - from.at[2]);
      const each = (from.ortho ?? 2 * far * Math.tan((from.fov * Math.PI) / 360)) / placed.height;
      void pan(-dx * each, dy * each);
      return;
    }
    // The picture follows the hand: dragged right, the eye goes round to the left.
    void orbit(h.pivot, -dx * TURN, dy * TURN);
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (held.current) holdSize(false);
    held.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };

  return (
    <>
      {moving && (
        <div
          ref={layer}
          className={styles.eyeOrbit}
          style={{ left: placed.left, top: placed.top, width: placed.width, height: placed.height }}
          data-testid={moving === "pan" ? "studio-eye-pan" : "studio-orbit"}
          data-over-picture=""
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        />
      )}
      {triad && (
        <svg
          className={styles.triad}
          style={{ right: 8, bottom: 8 }}
          width={BOX}
          height={BOX}
          viewBox={`0 0 ${BOX} ${BOX}`}
          role="img"
          aria-label={tx("The world's axes, as the picture's camera sees them")}
          data-testid="studio-triad"
        >
          {/* The one that points furthest away first, so the nearer are drawn over it. */}
          {[...triad]
            .sort((a, b) => a.z - b.z)
            .map(({ axis, x, y, z }) => (
              <g key={axis} className={styles.triadAxis} data-axis={axis} data-away={z < -0.3 ? "" : undefined}>
                <path className={styles.triadUnder} d={`M30 30L${f(30 + x * ARM)} ${f(30 - y * ARM)}`} />
                <path className={styles.triadLine} d={`M30 30L${f(30 + x * ARM)} ${f(30 - y * ARM)}`} />
                {Math.hypot(x, y) > 0.25 && (
                  <text x={f(30 + x * LETTER - 3.5)} y={f(30 - y * LETTER + 3.5)}>
                    {axis.toUpperCase()}
                  </text>
                )}
              </g>
            ))}
        </svg>
      )}
    </>
  );
}
