/**
 * A 3D game's picture fills its pane, as the depth frame's does, in every view.
 *
 * From an eye of the editor's own (Perspective, Top, Front, Side) the stage keeps no band
 * round the picture, and the engine draws it at the pane's size (`ownEye.ts`). Through the
 * game's camera the game's own picture, with its interface and at its own shape, stands where
 * the frame stands it, 24 px in from the pane's nearer edges; round it the engine draws the
 * world from the same camera with a field of view widened just so far that the game's
 * picture is the part in the middle (a picture asked for itself: picks, boxes and the eye kept
 * are not touched), dimmed, with a line round the game's own. An engine that draws from the
 * game's camera only (before r188), a playing game, a change compared (the kept game is drawn
 * from the game's camera alone, so the editor's eye is let go then) and a picture the engine
 * will not draw from there leave the pane's dark room round the game's picture.
 */
import { useEffect, useState, type CSSProperties, type RefObject } from "react";
import { call, commands } from "@/platform/ipc";
import { atScale, eyeAsked, lookFrom, useOwnEye, type Eye, type Size } from "./ownEye";
import { is3D } from "./space";
import { useStudio } from "./store";
import { useTrial } from "./trial";
import styles from "./DepthRoom.module.css";
import { placed } from "./placeNames";

/** How far in from the pane's edges the game's own picture stands, as the frame's game view. */
export const GAME_INSET = 24;

/** No band round an eye's picture: it fills the pane. */
const EDGE: CSSProperties = {
  "--pad-top": "0px",
  "--pad-right": "0px",
  "--pad-bottom": "0px",
  "--pad-left": "0px",
} as CSSProperties;
/** The game's own picture 24 in from the pane's nearer edges, centred. */
const INSET: CSSProperties = Object.fromEntries(
  ["top", "right", "bottom", "left"].map((side) => [`--pad-${side}`, `${GAME_INSET}px`]),
) as CSSProperties;

/** Whether the picture is a 3D game's drawn by an engine that draws from an eye of the editor's, in the Game layout. */
function useDeep(beside: boolean) {
  const solid = useStudio((s) => is3D(s.components));
  const has = useOwnEye((s) => s.has === true);
  return solid && has && !beside;
}

/** The stage's band round the picture: none from an eye of the editor's, the frame's inset through the game's camera. */
export function useDepthRoom(beside: boolean): CSSProperties | undefined {
  const deep = useDeep(beside);
  const own = useOwnEye((s) => s.eye !== null);
  if (!deep) return undefined;
  return own ? EDGE : INSET;
}

/**
 * The game's camera with its field of view widened so that, drawn at `pane`, the part of it
 * `tall` high in the middle is what the camera itself sees: the world round the game's picture.
 */
export function widened(game: Eye, pane: Size, tall: number): Eye {
  const half = Math.tan((game.fov * Math.PI) / 360) * (pane.height / tall);
  return { at: game.at, turn: game.turn, fov: (Math.atan(half) * 360) / Math.PI };
}

/** The game's picture's box in the pane, in the page's pixels. */
interface Hole {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Through the game's camera: the world round the game's own picture, dimmed, and a line round it. */
export function GameSurround({
  beside,
  stage,
  frame,
}: {
  beside: boolean;
  stage: RefObject<HTMLDivElement | null>;
  frame: RefObject<HTMLDivElement | null>;
}) {
  const deep = useDeep(beside);
  const own = useOwnEye((s) => s.eye !== null);
  const game = useOwnEye((s) => s.game);
  const picture = useStudio((s) => s.picture);
  const playing = useStudio((s) => s.playing);
  // Compared, the kept game is a second engine that draws from the game's camera: the game on
  // trial is looked at from there too, and nothing of it is drawn round the two.
  const comparing = useTrial((s) => s.comparing);
  useEffect(() => {
    if (comparing && own) void lookFrom(null);
  }, [comparing, own]);
  const wanted = deep && !own && !playing && !comparing && game !== null && picture !== null;
  // The pane and the game's picture in it, measured: what the world round it is asked for.
  const [room, setRoom] = useState<{ pane: Size; hole: Hole } | null>(null);
  useEffect(() => {
    const [at, pic] = [stage.current, frame.current];
    if (!wanted || !at || !pic) return;
    const measure = () => {
      const [outer, inner] = [at.getBoundingClientRect(), pic.getBoundingClientRect()];
      if (!outer.width || !outer.height || !inner.height) return;
      const hole = { x: inner.left - outer.left, y: inner.top - outer.top, width: inner.width, height: inner.height };
      setRoom((was) =>
        was &&
        was.pane.width === at.clientWidth &&
        was.pane.height === at.clientHeight &&
        Object.entries(hole).every(([k, v]) => was.hole[k as keyof Hole] === v)
          ? was
          : { pane: { width: at.clientWidth, height: at.clientHeight }, hole },
      );
    };
    measure();
    const watcher = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    watcher?.observe(at);
    watcher?.observe(pic);
    return () => watcher?.disconnect();
  }, [wanted, stage, frame, picture]);
  // The world round it, drawn for this moment: asked again with each picture of the game's.
  const [drawn, setDrawn] = useState<{ of: object; png: string } | null>(null);
  useEffect(() => {
    if (!wanted || !room || !game || !picture) return;
    let current = true;
    const eye = eyeAsked(widened(game, room.pane, room.hole.height), atScale(room.pane));
    call(commands.engineCapture(eye))
      .then((said) => current && setDrawn({ of: picture, png: said.png }))
      .catch(() => current && setDrawn(null));
    return () => {
      current = false;
    };
  }, [wanted, room, game, picture]);
  // Measured for another moment, or not wanted now: nothing round the game's picture.
  if (!wanted || !room || !drawn || drawn.of !== picture) return null;
  const { pane, hole } = room;
  return (
    <div className={styles.surround} data-testid="studio-game-surround" aria-hidden="true">
      <img className={styles.world} src={`data:image/png;base64,${drawn.png}`} alt="" draggable={false} />
      <svg className={styles.over} viewBox={`0 0 ${pane.width} ${pane.height}`}>
        <path
          className={styles.dim}
          fillRule="evenodd"
          d={`M0 0H${pane.width}V${pane.height}H0zM${hole.x} ${hole.y}h${hole.width}v${hole.height}h${-hole.width}z`}
        />
        <rect
          className={styles.edge}
          x={hole.x - 0.5}
          y={hole.y - 0.5}
          width={hole.width + 1}
          height={hole.height + 1}
          data-testid="studio-game-edge"
        />
      </svg>
    </div>
  );
}

// Labels the count names this file's parts by in a production build (placeNames.ts).
placed({ GameSurround });
