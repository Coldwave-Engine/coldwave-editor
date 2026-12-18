import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { T } from "@/ui";
import type { Stop } from "./stop";
import { useStudio } from "./store";
import styles from "./Surface.module.css";
import { Words } from "./Words";

/** The one place the game says why it is not going on: over its last picture, in plain words. */
export function StopCard({ stop, over }: { stop: Stop; over: boolean }) {
  const tx = useTx();
  const entities = useStudio((s) => s.entities);
  const its = stop.entity ? entities.find((e) => e.id === stop.entity || e.name === stop.entity) : null;
  const thing = its ? (its.name ?? its.id) : null;
  const line = stop.line === null ? null : stop.line + 1;
  const file = stop.name?.split("/").pop() ?? null;
  const title =
    stop.when === "tool"
      ? tx("The engine is not ready")
      : file && line !== null
        ? stop.when === "step"
          ? tx`${file} stops at line ${line}`
          : tx`${file} has a mistake on line ${line}`
        : file
          ? stop.when === "step"
            ? tx`${file} stopped the game`
            : stop.when === "reload"
              ? tx`${file} did not load`
              : tx`${file} has a mistake`
          : stop.when === "start"
            ? tx("The game could not start")
            : tx("The game stopped");
  return (
    <div className={over ? styles.stopOver : styles.stop} role="alert" data-when={stop.when}>
      <div className={styles.stopBody}>
        <h2 className={styles.stopTitle}>{title}</h2>
        <p className={styles.stopText}>
          <Words text={stop.message.charAt(0).toUpperCase() + stop.message.slice(1)} />
        </p>
        {thing && (
          // The thing the script was running for: a press picks it, in the picture and the list.
          <button
            type="button"
            className={styles.stopThing}
            data-testid="studio-stop-thing"
            onClick={() => void executeAction("studio.stop.pick")}
          >
            {thing}
          </button>
        )}
        <div className={styles.stopActions}>
          {stop.file && (
            <button type="button" className={styles.primary} onClick={() => void executeAction("studio.stop.open")}>
              {line === null ? tx`Open ${file ?? ""}` : tx`Open line ${line}`}
            </button>
          )}
          {stop.when !== "tool" && (
            <button
              type="button"
              className={styles.quietButton}
              onClick={() => void executeAction("studio.stop.askAgent")}
            >
              <T>Fix it for me</T>
            </button>
          )}
          {stop.when === "tool" ? (
            <button
              type="button"
              className={styles.quietButton}
              onClick={() => void executeAction("studio.game.detect")}
            >
              <T>Try again</T>
            </button>
          ) : (
            <button
              type="button"
              className={styles.quietButton}
              onClick={() => void executeAction("studio.stop.retry")}
            >
              <T>Try again</T>
            </button>
          )}
          {stop.when === "tool" && (
            <button
              type="button"
              className={styles.quietButton}
              onClick={() => void executeAction("studio.engine.choose")}
            >
              <T>Choose the engine…</T>
            </button>
          )}
        </div>
        <p className={styles.stopNote}>
          {stop.code && <span className={styles.stopCode}>{stop.code}</span>}
          {stop.when === "tool" ? null : stop.when === "start" ? (
            <T>The game starts by itself when you save a fix.</T>
          ) : (
            <T>Everything up to here still plays. The game goes on when you save a fix.</T>
          )}
        </p>
      </div>
    </div>
  );
}
