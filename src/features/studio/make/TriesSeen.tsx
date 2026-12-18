/**
 * Gen frame 8: the tries seen in the game. Over the game's stage, split side by side, a column a
 * try, each its game drawn by the engine from its own copy with that try in place (`seeTries`):
 * a few pictures from the game's step on, shown in turn at the game's own rate, so a walk is seen
 * to move. Pressing a column picks its try and makes it live: its copy follows the game as it
 * plays. Leaving Make (this going away) ends the live copy; Keep and Not these end it too.
 */
import { useEffect, useState } from "react";
import { useTx } from "@/platform/i18n";
import { useAssetsMode } from "../assetsMode";
import { onShown } from "../frames";
import { STEPS_PER_SECOND } from "../time";
import { followLive, pickTry, stopLive, useMake } from "./makeStore";
import { StepStrip } from "./StepStrip";
import styles from "./Make.module.css";

/** The picture of each column now: a count of the game's steps, shown in turn. */
function useTurn(every: number): number {
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTurn((t) => t + 1), (every * 1000) / STEPS_PER_SECOND);
    return () => clearInterval(id);
  }, [every]);
  return turn;
}

function useTriesOpen() {
  const making = useAssetsMode((s) => s.mode === "make");
  const made = useMake((s) => s.made);
  const kept = useMake((s) => s.kept);
  return !!made && !kept && making;
}

/** Undecided tries own the strip, even while previews load; Keep or Not these restores steps. */
export function KeptSteps() {
  return useTriesOpen() ? null : <StepStrip />;
}

export function TriesSeen() {
  const open = useTriesOpen();
  const seen = useMake((s) => s.seen);
  return open && seen ? <Columns /> : null;
}

function Columns() {
  const tx = useTx();
  const seen = useMake((s) => s.seen)!;
  const made = useMake((s) => s.made)!;
  const picked = useMake((s) => s.picked);
  const live = useMake((s) => s.live);
  const turn = useTurn(seen.tries[0]?.every ?? 4);
  // Live, the picked copy goes where the game goes; gone from here (Make left), it ends.
  useEffect(() => {
    const off = onShown(() => void followLive());
    return () => {
      off();
      void stopLive();
    };
  }, []);
  return (
    <div className={styles.seen} role="listbox" aria-label={tx("The tries, in the game")} data-testid="make-seen">
      {made.map((t, i) => {
        const pictures = seen.tries[i]?.pictures ?? [];
        const isLive = live?.n === t.n;
        const picture = isLive ? live.picture : pictures[turn % Math.max(1, pictures.length)];
        const letter = t.letter;
        const n = t.n;
        return (
          <button
            key={t.n}
            type="button"
            role="option"
            aria-selected={t.n === picked}
            className={styles.seenOne}
            data-try={t.letter}
            data-live={isLive ? "" : undefined}
            data-turn={isLive ? undefined : turn % Math.max(1, pictures.length)}
            onClick={(e) => {
              e.stopPropagation();
              void pickTry(t.n);
            }}
            // A press here is on a try, not on the game: the game does not pick, band or take the pointer.
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            {picture && <img src={`data:image/png;base64,${picture}`} alt={tx`${letter}: the game with try ${n}`} />}
            <span className={styles.seenTag}>
              {tx`${letter} · stub · try ${n}`}
              {isLive && <b className={styles.seenLive}>{tx("live")}</b>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
