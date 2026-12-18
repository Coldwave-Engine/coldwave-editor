/**
 * The Debug layout's stop, as the published frame draws it (time frame 5, "Stopped at a line,
 * stepping through time"): the game above, and under the ruler the stop itself: a head that
 * says where and in what, with the moves (Next line, Into, Out, Go on), the script's lines
 * around the line it stopped at, and the call path.
 */
import { useEffect } from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { bindingsFor, formatBinding, useKeymap } from "@/platform/keymap";
import { useTx } from "@/platform/i18n";
import { useFileLines, useThing } from "./held";
import { Icon } from "./Icon";
import { tokens } from "./lineWords";
import { place, type Pause } from "./pause";
import kit from "@/ui/kit/Kit.module.css";
import styles from "./DebugPanel.module.css";

/** Lines shown before the stopped one, and after it. */
const BEFORE = 5;
const AFTER = 10;

function keyOf(action: string): string {
  return bindingsFor(action)
    .map((binding) => formatBinding(binding))
    .join("  ");
}

export function DebugPanel({ pause }: { pause: Pause }) {
  const tx = useTx();
  useKeymap();
  const top = pause.frames[0];
  const thing = useThing(pause.entity);
  const lines = useFileLines(top?.file ?? null);
  // The thing the script was running for is picked when it stops: in the picture, the list and the inspector.
  const thingId = thing?.id ?? null;
  useEffect(() => {
    if (thingId) void executeAction("studio.selectEntity", thingId);
  }, [thingId, pause.step]);
  if (!top) return null;
  const where = place(top);
  const fn = top.name || top.script;
  const step = pause.step;
  const what = thing ? tx`in ${fn}, for ${thing.name}, inside step ${step}` : tx`in ${fn}, inside step ${step}`;
  const moves = [
    { how: "over", icon: "over", label: tx("Next line") },
    { how: "into", icon: "into", label: tx("Into") },
    { how: "out", icon: "out", label: tx("Out") },
  ] as const;
  const first = Math.max(1, top.line - BEFORE);
  const shown = (lines ?? []).slice(first - 1, top.line + AFTER);
  return (
    <div className={styles.panel} role="region" aria-label={tx("Stopped")}>
      <div className={styles.head}>
        <span className={styles.square} aria-hidden="true" />
        <b className={styles.where}>{stoppedAt(where, tx)}</b>
        <span className={kit.q}>{what}</span>
        <span className={styles.grow} />
        {moves.map(({ how, icon, label }) => {
          const key = keyOf(`studio.pause.${how}`);
          return (
            <button
              key={how}
              type="button"
              className={clsx(kit.btn, kit.quiet, styles.move)}
              title={key ? `${label}  ${key}` : label}
              onClick={() => void executeAction(`studio.pause.${how}`)}
            >
              <Icon name={icon} small />
              {label}
            </button>
          );
        })}
        <button
          type="button"
          className={clsx(kit.btn, styles.move)}
          title={keyOf("studio.pause.continue") ? `${tx("Go on")}  ${keyOf("studio.pause.continue")}` : tx("Go on")}
          onClick={() => void executeAction("studio.pause.continue")}
        >
          <Icon name="play" small solid />
          {tx("Go on")}
        </button>
      </div>
      <div className={styles.body}>
        <div className={styles.source} aria-label={tx`${top.script} around line ${top.line}`}>
          {shown.map((text, i) => {
            const number = first + i;
            const here = number === top.line;
            return (
              <div key={number} className={styles.line} data-at={here || undefined}>
                <span className={styles.gutter}>
                  <i>{here && <span className={styles.mark} aria-hidden="true" />}</i>
                  <b>{number}</b>
                </span>
                <span className={styles.text}>
                  {tokens(text.replace(/\t/g, "    ")).map((t, k) => (
                    <span key={k} className={t.kind ? styles[t.kind] : undefined}>
                      {t.text}
                    </span>
                  ))}
                </span>
              </div>
            );
          })}
        </div>
        <div className={styles.path}>
          <div className={styles.pathHead}>{tx("Call path")}</div>
          {pause.frames.map((frame, i) => {
            const caller = frame.name || frame.script;
            const named = i === 0 && thing ? forThing(caller, thing.name, tx) : caller;
            return (
              <button
                key={`${i}:${frame.script}:${frame.line}`}
                type="button"
                className={styles.pathRow}
                aria-selected={i === pause.frame}
                onClick={() => void executeAction("studio.pause.frame", i)}
              >
                <span>{i === 0 ? named : tx`called by ${caller}`}</span>
                <span className={styles.place}>{place(frame)}</span>
              </button>
            );
          })}
          <div className={styles.pathRow}>
            <span>{tx("called by the engine")}</span>
            <span className={styles.place}>{tx`step ${step}`}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** "patrol, for slime_1": the function, and the thing it was running for. */
function forThing(caller: string, thing: string, tx: ReturnType<typeof useTx>): string {
  return tx`${caller}, for ${thing}`;
}

function stoppedAt(top: string, tx: ReturnType<typeof useTx>): string {
  return tx`Stopped at ${top}`;
}
