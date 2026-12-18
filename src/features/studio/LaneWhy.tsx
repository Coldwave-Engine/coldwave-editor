/**
 * The Why? card of a point of the watched value's lane (time frame 2): hung beside the point,
 * 360 wide, on the side of the lane with room. Its head says the value and the step; its rows
 * who wrote it (a line opens in Code), the functions that called that one (none: the engine
 * called it), and the value one step before with a way there. The engine gives no words for
 * the line itself to this editor, so the card names the line and its function, not its text.
 */
import { useEffect } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import type { EngineWriter } from "@/platform/ipc";
import { Icon } from "@/ui/kit/Icon";
import { closeLaneWhy, useLaneWhy } from "./pointWhy";
import { grouped } from "./time";
import { useWatch } from "./watch";
import { whereOf, whereText } from "./whyModel";
import styles from "./Studio.module.css";
import lane from "./WatchLane.module.css";

const WIDTH = 360;
const BESIDE = 14;

/** A number to one place, as the lane writes it; anything else as it is. */
export function oneplace(value: unknown): string {
  if (typeof value === "number") return value.toFixed(1);
  if (value && typeof value === "object" && "value" in value) return oneplace((value as { value: unknown }).value);
  if (value === null || value === undefined) return "";
  return typeof value === "string" ? value : JSON.stringify(value);
}

function Line({ file, line }: { file: string; line: number }) {
  const tx = useTx();
  const where = whereText({ file, line });
  return (
    <button
      type="button"
      className={styles.whyCardLink}
      title={tx`Open ${where} in Code`}
      onClick={() => void executeAction("studio.why.open", { file, line })}
    >
      {where}
    </button>
  );
}

function Written({ writer }: { writer: EngineWriter }) {
  const tx = useTx();
  const where = whereOf(writer);
  if (where && (writer.kind === "script" || writer.kind === "scene"))
    return (
      <>
        <Line file={where.file} line={where.line} />
        {writer.kind === "script" && where.function && (
          <>
            : <b className={styles.whyCardName}>{where.function}</b>
          </>
        )}
      </>
    );
  if (writer.kind === "system" && writer.system) return <>{tx`the engine's ${writer.system}`}</>;
  if (writer.kind === "client") return <>{writer.who && writer.who !== "a client" ? writer.who : tx("the editor")}</>;
  if (writer.kind === "default") return <>{tx("nothing: the part's start value")}</>;
  if (writer.kind === "unknown") return <>{tx("not known: written before the game was watched")}</>;
  return <>{tx("the engine")}</>;
}

/** Who called the function that wrote: the nearest first; none, the engine called it in the step. */
function Called({ writer, step }: { writer: EngineWriter; step: number }) {
  const tx = useTx();
  if (writer.callers.length)
    return (
      <>
        {writer.callers.map((c, i) => (
          <span key={`${c.file}:${c.line}`}>
            {i > 0 && ", "}
            <b className={styles.whyCardName}>{c.function ?? tx("the top level")}</b> ·{" "}
            <Line file={c.file} line={c.line} />
          </span>
        ))}
      </>
    );
  const fn = writer.function ?? "";
  const at = grouped(step);
  return (
    <>
      <b className={styles.whyCardName}>{fn}</b>
      {tx`, by the engine in step ${at}`}
    </>
  );
}

export function LaneWhy({ width, height }: { width: number; height: number }) {
  const tx = useTx();
  const { at, busy, value, here, before, problem } = useLaneWhy();
  const watched = useWatch((s) => s.watched);
  useEffect(() => {
    if (!at) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && closeLaneWhy();
    const away = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest("[data-lane-why],[data-watch-point]")) closeLaneWhy();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", away, true);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", away, true);
    };
  }, [at]);
  if (!at || !watched) return null;
  const name = `${watched.name}.${watched.field}`;
  const writer = value?.writer ?? null;
  const step = grouped(at.step);
  const was = at.step - 1;
  const wasAt = grouped(Math.max(0, was));
  // Beside the point, on the side with room; its top near the point, never above the lane.
  const left = at.x > width / 2 ? at.x - BESIDE - WIDTH : at.x + BESIDE;
  const top = Math.max(-2, Math.min(at.y - 60, height - 60));
  const called = writer?.kind === "script" && (writer.callers.length > 0 || writer.function);
  return (
    <div
      className={lane.why}
      role="dialog"
      aria-label={tx("Why this value")}
      data-lane-why=""
      data-busy={busy || undefined}
      style={{ left, top, width: WIDTH }}
    >
      <div className={styles.whyCardHead} data-testid="studio-lane-why-head">
        <span className={styles.whyCardTitle}>
          <b className={styles.whyCardName}>{name}</b> {tx("is")}{" "}
          <b className={styles.whyCardName}>{here !== undefined ? oneplace(here) : ""}</b>
        </span>
        <span className={styles.whyCardStep}>{tx`step ${step}`}</span>
        <button
          type="button"
          className={styles.whyCardClose}
          aria-label={tx("Close")}
          title={tx("Close  Esc")}
          onClick={closeLaneWhy}
        >
          <Icon name="x" small />
        </button>
      </div>
      {problem && (
        <p className={styles.whyCardNote} role="alert">
          {problem}
        </p>
      )}
      <div className={styles.whyCardRows}>
        {writer && (
          <div className={styles.whyCardRow} data-why="written">
            <span className={styles.whyCardLabel}>{tx("Written by")}</span>
            <span className={styles.whyCardSays}>
              <Written writer={writer} />
            </span>
          </div>
        )}
        {writer && called && (
          <div className={styles.whyCardRow} data-why="called">
            <span className={styles.whyCardLabel}>{tx("Called by")}</span>
            <span className={styles.whyCardSays}>
              <Called writer={writer} step={at.step} />
            </span>
          </div>
        )}
        {writer && before !== undefined && (
          <div className={styles.whyCardRow} data-why="before">
            <span className={styles.whyCardLabel}>{tx("Before")}</span>
            <span className={styles.whyCardSays}>
              <b className={styles.whyCardName}>{oneplace(before)}</b> {tx`at step ${wasAt}`}
            </span>
            <span className={styles.whyCardAside}>
              <button
                type="button"
                className={styles.whyCardGo}
                onClick={() => void executeAction("studio.game.seek", was)}
              >
                {tx`Go to step ${wasAt}`}
              </button>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
