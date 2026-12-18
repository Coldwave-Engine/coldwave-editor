/**
 * The start screen's front when no game can run, in the place a game would be shown, with your
 * games still listed beside it (the editor's frames "Never a dead end"): no engine at all on a
 * first run (home.html, w10), or the engine inside the app damaged (make frame "The engine
 * inside the app is damaged": one sentence, the press, and the engine's numbers, small).
 */
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import type { EngineDamage } from "@/platform/ipc";
import kit from "@/ui/kit/Kit.module.css";
import styles from "./Landing.module.css";
import own from "./EngineFronts.module.css";

/** A first run with no engine (home.html, w10): one sentence, and the way to the engine where a game would be made. */
export function NoEngineFront() {
  const tx = useTx();
  return (
    <>
      <div className={styles.meta} data-part="meta">
        <div className={styles.name} data-part="name">
          {tx("No engine found")}
        </div>
        <p className={styles.about} data-part="about">
          {tx(
            "Coldwave makes and runs games with its engine, and the finished games come with it. Choose where it is, and the first one plays here.",
          )}
        </p>
        <span className={styles.gap} />
        <div className={styles.go} data-part="go">
          <button
            type="button"
            className={`${kit.btn} ${kit.forward}`}
            onClick={() => void executeAction("studio.engine.choose")}
          >
            {tx("Choose the engine…")}
          </button>
        </div>
      </div>
      <div className={styles.stage} data-part="stage" data-still data-testid="start-stage" />
    </>
  );
}

/** A number as the frame writes it, its first eight digits. */
const short = (sum: string) => sum.slice(0, 8);

/**
 * The engine inside the app does not match what was put there. Repair fetches it again; where
 * from is not decided yet, so the press says so, and choosing another engine is the way on.
 */
export function DamagedFront({ damage }: { damage: EngineDamage }) {
  const tx = useTx();
  const revision = damage.version?.match(/\br\d+\b/)?.[0] ?? null;
  const found = damage.found ? tx`${short(damage.found)} found` : tx("the file is not there");
  const expected = short(damage.expected);
  // As the frame draws it: where the game would be, one sentence, the press and the numbers, small.
  return (
    <div className={`${styles.stage} ${own.stage}`} data-still data-testid="start-stage">
      <div className={own.said} role="alert" data-testid="start-damaged">
        <b>{tx("The engine inside the app is damaged.")}</b>
        <p>
          {tx("One of its files does not match its number, so no game can run.")}{" "}
          {tx("Repairing fetches it again; where from is not decided yet, so choose an engine meanwhile.")}
        </p>
        <div className={own.presses}>
          <button
            type="button"
            className={`${kit.btn} ${kit.forward} ${own.repair}`}
            disabled
            title={tx("Repair fetches the engine again, and where it is fetched from is not set yet")}
            data-testid="start-repair"
          >
            {tx("Repair the engine")}
          </button>
          <button type="button" className={kit.btn} onClick={() => void executeAction("studio.engine.choose")}>
            {tx("Choose the engine…")}
          </button>
        </div>
        <small className={`${kit.mn} ${own.numbers}`} data-testid="start-damage-numbers">
          {revision ? tx`engine ${revision}` : tx("the engine")} · {damage.file} · {tx`${expected} expected`}, {found}
        </small>
      </div>
    </div>
  );
}
