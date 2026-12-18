/**
 * What each player held, as the engine recorded it: a bar from the step an action was held
 * to the step it was let go, an action a line, and its name on the bar where it fits.
 */
import { useTx } from "@/platform/i18n";
import { useInput } from "./input";
import { useStudio } from "./store";
import { share, type Span } from "./span";
import { clock } from "./time";
import styles from "./Surface.module.css";
import { placed } from "./placeNames";

/** Actions held at once are drawn a line each, this many lines to the row. */
const INPUT_LINES = 3;

export function InputLane({ span }: { span: Span }) {
  const tx = useTx();
  const step = useStudio((s) => s.step);
  const runs = useInput((s) => s.runs);
  const actions = [...new Set(runs.map((r) => `${r.player}:${r.action}`))];
  const place = (s: number) => `${Math.max(0, Math.min(100, share(span, s) * 100))}%`;
  return (
    <div className={styles.input} role="group" aria-label={tx("What was held")}>
      {runs.map((r) => {
        if ((r.to ?? step) < span.from || r.from > span.to) return null;
        const line = actions.indexOf(`${r.player}:${r.action}`) % INPUT_LINES;
        const to = r.to ?? step;
        const player = r.player + 1;
        const who = r.player ? tx`player ${player}` : "";
        const held = `${r.action}${who ? ` (${who})` : ""}`;
        return (
          <i
            key={`${r.player}:${r.action}:${r.from}`}
            className={styles.held}
            data-action={r.action}
            style={{ left: place(r.from), width: `calc(${place(to)} - ${place(r.from)})`, top: 4 + line * 6 }}
            title={`${held} · ${clock(r.from)} – ${clock(to)}`}
          />
        );
      })}
    </div>
  );
}

// Labels the count names this file's parts by in a production build (placeNames.ts).
placed({ InputLane });
