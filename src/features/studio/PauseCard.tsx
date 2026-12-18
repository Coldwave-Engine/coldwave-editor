import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { bindingsFor, formatBinding, useKeymap } from "@/platform/keymap";
import { T } from "@/ui";
import { cornerAt, place, readCorner, writeCorner, type Corner, type Pause, type PauseValue } from "./pause";
import { PauseWatches } from "./PauseWatches";
import surface from "./Surface.module.css";
import styles from "./Pause.module.css";

function Value({ value, depth }: { value: PauseValue; depth: number }) {
  const row = (
    <>
      <span className={styles.name} style={{ paddingLeft: depth * 14 }}>
        {value.name}
      </span>
      <span className={value.changed ? `${styles.value} ${styles.changed}` : styles.value} title={value.full}>
        {value.value}
      </span>
    </>
  );
  return (
    <>
      {value.ref === null ? (
        <div className={styles.row}>{row}</div>
      ) : (
        <button
          type="button"
          className={styles.row}
          aria-expanded={value.entries !== null}
          onClick={() => void executeAction("studio.pause.open", value.ref)}
        >
          {row}
        </button>
      )}
      {value.entries?.map((entry) => (
        <Value key={entry.name} value={entry} depth={depth + 1} />
      ))}
    </>
  );
}

const CORNER: Record<Corner, string | undefined> = {
  "top-start": styles.topStart,
  "top-end": styles.topEnd,
  "bottom-start": styles.bottomStart,
  "bottom-end": styles.bottomEnd,
};

/**
 * A script stopped at a line: a card at a corner of the game's picture, which stays in
 * view as the stop left it; with the Display out of view, at a corner of the code. Where,
 * in which functions, with what values, and how to go on. A press on a function opens its
 * line. Dragged by its title it goes to the corner it is let go nearest, and stays there.
 */
export function PauseCard({ pause, inCode = false }: { pause: Pause; inCode?: boolean }) {
  const tx = useTx();
  const where = inCode ? "code" : "game";
  const [corner, setCorner] = useState<Corner>(() => readCorner(where));
  const [moved, setMoved] = useState<{ x: number; y: number } | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const top = pause.frames[0];
  const run = (action: string, arg?: unknown) => () => void executeAction(action, arg);
  // Each move's key in the keymap in use, said when its button is pointed at.
  useKeymap();
  const key = (action: string) =>
    bindingsFor(action)
      .map((binding) => formatBinding(binding))
      .join("  ") || undefined;
  const files = pause.waiting.join(", ");

  const drag = (down: ReactPointerEvent) => {
    if (down.button !== 0) return;
    const move = (e: PointerEvent) => setMoved({ x: e.clientX - down.clientX, y: e.clientY - down.clientY });
    const up = (e: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      const around = card.current?.offsetParent?.getBoundingClientRect();
      const now = card.current?.getBoundingClientRect();
      setMoved(null);
      if (e.type !== "pointerup" || !around || !now) return;
      const next = cornerAt(around, now);
      setCorner(next);
      writeCorner(where, next);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  return (
    <div
      ref={card}
      className={[styles.card, inCode && styles.inCode, CORNER[corner]].filter(Boolean).join(" ")}
      style={moved ? { transform: `translate(${moved.x}px, ${moved.y}px)` } : undefined}
      role="status"
      data-testid="studio-pause"
    >
      <h2 className={styles.title} onPointerDown={drag}>
        {top ? tx`Stopped at ${place(top)}` : tx("Stopped")}
      </h2>
      {pause.error && <p className={styles.error}>{pause.error}</p>}
      <div className={styles.lists}>
        <div className={styles.rows}>
          {pause.frames.map((frame, i) => {
            const caller = frame.name || frame.script;
            return (
              <button
                key={i}
                type="button"
                className={styles.row}
                aria-current={i === pause.frame}
                onClick={run("studio.pause.frame", i)}
              >
                <span className={styles.name}>{i === 0 ? caller : tx`called by ${caller}`}</span>
                <span className={styles.value}>{place(frame)}</span>
              </button>
            );
          })}
        </div>
        {pause.values.length > 0 && (
          <div className={styles.rows}>
            {pause.values.map((value) => (
              <Value key={value.name} value={value} depth={0} />
            ))}
          </div>
        )}
      </div>
      {/* Out of the lists that scroll: the watches and their field stay in view. */}
      <PauseWatches />
      <div className={styles.controls}>
        <button
          type="button"
          className={surface.primary}
          title={key("studio.pause.continue")}
          onClick={run("studio.pause.continue")}
        >
          <T>Go on</T>
        </button>
        <button
          type="button"
          className={`${surface.quietButton} ${styles.step}`}
          title={key("studio.pause.over")}
          onClick={run("studio.pause.over")}
        >
          <T>Next line</T>
        </button>
        <button
          type="button"
          className={`${surface.quietButton} ${styles.step}`}
          title={key("studio.pause.into")}
          onClick={run("studio.pause.into")}
        >
          <T>Into the call</T>
        </button>
        <button
          type="button"
          className={`${surface.quietButton} ${styles.step}`}
          title={key("studio.pause.out")}
          onClick={run("studio.pause.out")}
        >
          <T>Out to the caller</T>
        </button>
        <button
          type="button"
          className={`${surface.quietButton} ${styles.step} ${styles.ask}`}
          onClick={run("studio.pause.ask")}
        >
          <T>Ask about this stop</T>
        </button>
      </div>
      {pause.waiting.length > 0 && (
        <p className={styles.note}>{tx`${files} changed: applies when the script goes on`}</p>
      )}
    </div>
  );
}
