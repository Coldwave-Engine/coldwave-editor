/**
 * "Why?" of a game that is behind (rest frame 10): the dock's panel that says how many steps a
 * second the game makes of the sixty it owes, where a median step's time goes (each script,
 * physics, the rest), the worst steps and each script's share. The rate is counted here; every
 * time is the engine's (`profile.steps`), read again as the count is.
 */
import { useEffect } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Said } from "@/ui/kit/Said";
import { usePace } from "./gamePace";
import { readBehind, REST, useBehind, type Behind, type BehindPart } from "./behindSteps";
import { grouped } from "./time";
import own from "./StepsBehind.module.css";
import styles from "./Surface.module.css";

/** The time a step has at sixty steps a second. */
const STEP_MS = 1000 / 60;
const ms1 = (n: number) => n.toFixed(1);
/** The parts' stack fades from the first to the last, as the frame's. */
const SHADES = [1, 0.75, 0.55, 0.35];

/** "flicker.luau", "physics", "the rest": a part as a row says it. */
function partName(part: BehindPart, tx: ReturnType<typeof useTx>): string {
  return part.kind === "physics" ? tx("physics") : part.kind === "rest" ? tx(REST) : part.name;
}

/** Each script's share, the largest three by name and the others together. */
function sharesSaid(behind: Behind, tx: ReturnType<typeof useTx>): string {
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  const shown = behind.shares.slice(0, 3).map((s) => `${s.script} ${pct(s.share)}`);
  const others = behind.shares.slice(3);
  if (others.length) {
    const more = others.length;
    const share = pct(others.reduce((t, s) => t + s.share, 0));
    shown.push(tx`${more} more ${share}`);
  }
  return shown.join(" · ");
}

export function StepsBehind() {
  const tx = useTx();
  const pace = usePace((s) => s.pace);
  const behind = useBehind((s) => s.behind);
  const problem = useBehind((s) => s.problem);
  // Read again with the count, once a second: the steps of the seconds counted.
  useEffect(() => {
    if (pace) void readBehind(pace.steps * pace.seconds);
  }, [pace]);
  const steps = pace ? Math.round(pace.steps) : null;
  const wanted = pace ? Math.round(pace.wanted) : 60;
  const seconds = pace ? Math.round(pace.seconds) : null;
  const median = behind ? ms1(behind.median) : null;
  const scale = behind ? Math.max(behind.median, STEP_MS) : STEP_MS;
  const parts = behind?.parts.filter((p) => p.ms > 0) ?? [];
  // The part that takes the most of a step that is over its time: said in amber, and asked about.
  const top =
    behind && behind.median > STEP_MS
      ? parts.reduce<BehindPart | null>((m, p) => (!m || p.ms > m.ms ? p : m), null)
      : null;
  return (
    <div className={styles.profiler} data-testid="studio-behind">
      <div className={styles.profilerHead}>
        <b>{steps === null ? tx("Where a step's time goes") : tx`${steps} of ${wanted} steps a second`}</b>
        {behind && seconds !== null && (
          <span className={styles.profilerQuiet}>
            {tx("the median step takes")}{" "}
            <span className={own.num} data-over={behind.median > STEP_MS || undefined}>
              {tx`${median} ms`}
            </span>{" "}
            {tx`of the 16.7 a step has · from the engine's step times, the last ${seconds} s`}
          </span>
        )}
        <span className={styles.profilerGrow} />
        <button
          type="button"
          className={styles.profilerClose}
          title={tx("Close")}
          aria-label={tx("Close why the game is behind")}
          onClick={() => void executeAction("studio.dock.close")}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
          </svg>
        </button>
      </div>
      {!behind ? (
        <p className={styles.profilerSaid}>
          {problem ? (
            <Said plain={tx("The engine did not give the steps' times just now.")} said={problem} />
          ) : (
            tx("Play the game: its steps are read as the engine measured them.")
          )}
        </p>
      ) : (
        <div className={styles.profilerBody}>
          <div className={styles.profilerLeft}>
            <div className={own.title}>{tx("Where a median step goes")}</div>
            <div className={own.stack} aria-hidden="true">
              {parts.map((p, i) => {
                const left = parts.slice(0, i).reduce((t, q) => t + q.ms, 0);
                return (
                  <b
                    key={p.name}
                    style={{
                      left: `${(left / scale) * 100}%`,
                      width: `calc(${(p.ms / scale) * 100}% - 1px)`,
                      opacity: SHADES[Math.min(i, SHADES.length - 1)],
                    }}
                  />
                );
              })}
              <u style={{ left: `${(STEP_MS / scale) * 100}%` }}>
                <span>{tx("16.7 ms")}</span>
              </u>
            </div>
            {parts.map((p) => (
              <div key={p.name} className={own.row} data-part={p.kind} data-top={p === top || undefined}>
                <span>{partName(p, tx)}</span>
                <i>
                  <b style={{ width: `${Math.min(100, (p.ms / scale) * 100)}%` }} />
                </i>
                <span>{tx`${ms1(p.ms)} ms`}</span>
              </div>
            ))}
            {top && (
              <p className={own.note}>
                <span className={own.over}>
                  {tx`${partName(top, tx)} takes ${ms1(top.ms)} ms a step, of the 16.7 a step has.`}
                </span>{" "}
                <button
                  type="button"
                  className={styles.profilerAsk}
                  title={tx("Hand this answer to the conversation")}
                  onClick={() => void executeAction("studio.behind.ask")}
                >
                  {tx("Ask Claude about it")}
                </button>
              </p>
            )}
            {behind.drawing > 0 && (
              <p className={own.after}>
                {tx("After each step, and no part of its time:")}{" "}
                {tx`drawing its picture ${behind.drawing.toFixed(2)} ms`}
              </p>
            )}
          </div>
          <div className={styles.profilerRight}>
            <div className={own.rightTitle}>{tx("The worst steps")}</div>
            {behind.worst.map((w) => (
              <button
                key={w.step}
                type="button"
                className={own.worst}
                data-worst={w.step}
                title={tx`Go to step ${grouped(w.step)}`}
                onClick={() => void executeAction("studio.game.seek", w.step)}
              >
                <span>{grouped(w.step)}</span>
                <span data-over={w.ms > STEP_MS || undefined}>{tx`${ms1(w.ms)} ms`}</span>
                <span>{w.most === REST ? tx(REST) : w.most === "physics" ? tx("physics") : w.most}</span>
              </button>
            ))}
            {behind.shares.length > 0 && (
              <>
                <div className={own.shareTitle}>{tx("Each script's share")}</div>
                <div className={own.shares}>{sharesSaid(behind, tx)}</div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
