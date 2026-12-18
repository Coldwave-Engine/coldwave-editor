/**
 * Tuning's path ahead on the picture (rest frame 4): where the hero will be over the next two
 * seconds, dotted, at the new value (ending in a ring, "in 2 s") and at the old one (quieter,
 * ending "was 280"). And in the Tuning card, the line that says what is drawn, or
 * why nothing is. The points are the engine's (pathAhead.ts); the camera as it stands places them.
 */
import { useTx } from "@/platform/i18n";
import { numberText } from "./gameSaid";
import type { Size } from "./model";
import { type Point, usePathAhead } from "./pathAhead";
import { useTuning } from "./tuning";
import type { View } from "./tiles";
import styles from "./PathAheadView.module.css";

/** A world point as percentages of the picture, as the camera shows it (no camera: the same). */
export function onPicture(p: Point, view: View | null, frame: Size): { x: number; y: number } {
  const zoom = view?.zoom ?? 1;
  const x = view ? (p.x - view.x) * zoom + frame.width / 2 : p.x;
  const y = view ? (p.y - view.y) * zoom + frame.height / 2 : p.y;
  return { x: (x / frame.width) * 100, y: (1 - y / frame.height) * 100 };
}

function Path({
  points,
  view,
  frame,
  kind,
  label,
}: {
  points: Point[];
  view: View | null;
  frame: Size;
  kind: "now" | "old";
  label: string;
}) {
  if (points.length < 2) return null;
  const shown = points.map((p) => onPicture(p, view, frame));
  const end = shown.at(-1)!;
  return (
    <>
      <svg className={styles.svg} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <polyline
          className={styles.line}
          data-kind={kind}
          points={shown.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ")}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <span className={styles.end} data-kind={kind} style={{ left: `${end.x}%`, top: `${end.y}%` }}>
        <i />
        <span>{label}</span>
      </span>
    </>
  );
}

/** Both paths over the picture, while a number is scrubbed and the engine has said where. */
export function PathAheadOnPicture({ picture }: { picture: Size }) {
  const tx = useTx();
  const { name, old, now, view, was } = usePathAhead();
  const value = useTuning((s) => s.values?.find((t) => t.name === name)?.value ?? null);
  if (!name || (!old && !now)) return null;
  const nowText = value === null ? "" : numberText(value);
  const wasText = was === null ? "" : numberText(was);
  return (
    <div
      className={styles.paths}
      data-testid="studio-path-ahead"
      role="img"
      aria-label={tx`The path ahead at ${nowText} and at ${wasText}`}
    >
      {old && <Path points={old} view={view} frame={picture} kind="old" label={tx`was ${wasText}`} />}
      {now && <Path points={now} view={view} frame={picture} kind="now" label={tx("in 2 s")} />}
    </div>
  );
}

/** The Tuning card's line under the numbers: what the picture draws, or why it draws nothing. */
export function PathAheadLine() {
  const tx = useTx();
  const { name, hero, none, now } = usePathAhead();
  if (!name) return null;
  // Drawn, the picture says it; the line says only why nothing is drawn.
  if (!none && now) return null;
  const said =
    none === "no hero"
      ? tx("Pick the hero to see where it will be at each value.")
      : none === "playing"
        ? tx("Pause the game to see where the hero will be at each value.")
        : none === "unread"
          ? tx("The engine did not say where the hero will be.")
          : tx`Reading where ${hero} will be…`;
  return (
    <p className={styles.said} data-testid="studio-path-ahead-line">
      {said}
    </p>
  );
}
