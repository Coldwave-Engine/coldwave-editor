/**
 * The Grid of the picture's eye: a faint line every tile over the picture, in the world's
 * units as the engine says the picture shows them (`frame.view`), from the tile map's corner.
 * Drawn only while the switch is on, the game has tiles and the engine says what the picture shows.
 */
import type { RefObject } from "react";
import { gridLines, useEye, useTileCell } from "./switches";
import { usePlaced, useShownView } from "./Rulers";
import styles from "./Eye.module.css";

/** Where Snap to the tiles put a moved thing's edge: a line across the picture there, while the move lasts. */
export function SnapGuide({
  stage,
  pic,
}: {
  stage: RefObject<HTMLDivElement | null>;
  pic: RefObject<HTMLDivElement | null>;
}) {
  const guide = useEye((s) => s.guide);
  const placed = usePlaced(stage, pic);
  const view = useShownView(guide !== null);
  if (
    !guide ||
    !placed ||
    !view ||
    view.left === null ||
    view.right === null ||
    view.top === null ||
    view.bottom === null
  )
    return null;
  const x = guide.x === null ? null : ((guide.x - view.left) / (view.right - view.left)) * placed.width;
  const y = guide.y === null ? null : ((view.top - guide.y) / (view.top - view.bottom)) * placed.height;
  const line = (at: number) => Math.round(at) + 0.5;
  return (
    <svg
      className={styles.guide}
      style={{ left: placed.left, top: placed.top, width: placed.width, height: placed.height }}
      viewBox={`0 0 ${placed.width} ${placed.height}`}
      aria-hidden="true"
      data-testid="studio-snap-guide"
    >
      <path
        d={[x === null ? "" : `M${line(x)} 0V${placed.height}`, y === null ? "" : `M0 ${line(y)}H${placed.width}`].join(
          "",
        )}
      />
    </svg>
  );
}

export function PictureGrid({
  stage,
  pic,
}: {
  stage: RefObject<HTMLDivElement | null>;
  pic: RefObject<HTMLDivElement | null>;
}) {
  const on = useEye((s) => s.grid);
  const placed = usePlaced(stage, pic);
  const view = useShownView(on);
  const cell = useTileCell();
  if (
    !on ||
    !cell ||
    !placed ||
    !view ||
    view.left === null ||
    view.right === null ||
    view.top === null ||
    view.bottom === null
  )
    return null;
  const across = gridLines(view.left, view.right, placed.width, cell.w, cell.x);
  // Down the picture y falls: its top edge shows view.top.
  const down = gridLines(view.top, view.bottom, placed.height, cell.h, cell.y);
  const line = (at: number) => Math.round(at) + 0.5;
  return (
    <svg
      className={styles.grid}
      style={{ left: placed.left, top: placed.top, width: placed.width, height: placed.height }}
      viewBox={`0 0 ${placed.width} ${placed.height}`}
      aria-hidden="true"
      data-testid="studio-grid"
      data-cell={`${cell.w}x${cell.h}`}
    >
      <path
        d={[
          ...across.map((x) => `M${line(x)} 0V${placed.height}`),
          ...down.map((y) => `M0 ${line(y)}H${placed.width}`),
        ].join("")}
      />
    </svg>
  );
}
