import { useTx } from "@/platform/i18n";
import type { KeyLine } from "./keyboard";
import styles from "./KeyMap.module.css";

/**
 * Which key does what, under "Click to play": one line per action of the game's key map, with
 * its keys by the names the project writes, per player when there are several; and the two
 * actions the pointer's place goes to. The engine's answer (`input.keys`), as it gave it.
 */
export function KeyMap({ lines }: { lines: readonly KeyLine[] }) {
  const tx = useTx();
  if (!lines.length) return null;
  const several = lines.some((line) => line.player !== lines[0]!.player);
  // The engine counts players from 0; a person, from 1.
  const player = (index: number) => {
    const number = index + 1;
    return tx`Player ${number}`;
  };
  return (
    <span className={styles.map} data-testid="studio-keys" data-several={several || undefined}>
      {lines.map((line) => (
        <span key={`${line.player}:${line.action}`} className={styles.line}>
          {several && <span>{player(line.player)}</span>}
          <span className={styles.action}>{line.action}</span>
          {line.pointer ? (
            <span>{tx("where the pointer is")}</span>
          ) : (
            <span className={styles.keys}>{line.keys.join(" · ")}</span>
          )}
        </span>
      ))}
    </span>
  );
}
