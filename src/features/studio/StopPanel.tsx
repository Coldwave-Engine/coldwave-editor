/**
 * A script held at a line, as the published frame draws it (code frame 2, "Stopped at a
 * line"): the dock's Stopped panel, over the lanes, in columns side by side: the call path
 * (the function it stopped in, who called it, and the step of the game it is inside), the
 * values of the function picked there, and the watches. Over the picture, the thing the
 * script was running for is outlined in red with its name, and a tag says so. The step
 * keys are the transport's.
 */
import clsx from "clsx";
import { useLayoutEffect, useRef, useState } from "react";
import { executeAction } from "@/platform/actions";
import { bindingsFor, formatBinding, useKeymap } from "@/platform/keymap";
import { useTx } from "@/platform/i18n";
import { useBoxOf } from "./held";
import { Icon } from "./Icon";
import { useEditorStatus } from "@/editor/core/controller";
import { useStudioLayout } from "./layout";
import { errorWords, place, stopPlace, usePause, type Pause, type PauseValue } from "./pause";
import { useStudio } from "./store";
import { stopsBefore, useStopsSeen } from "./stopsSeen";
import { clock, grouped } from "./time";
import kit from "@/ui/kit/Kit.module.css";
import styles from "./StopPanel.module.css";
import record from "./RecordRun.module.css";
import surface from "./Surface.module.css";

/** The transport's own key look. */
const keyStyle = surface.key;

/** A row of a table that opens: a small chevron, right or down. */
function Chevron({ open }: { open: boolean }) {
  return (
    <svg className={styles.chevron} viewBox="0 0 10 10" aria-hidden="true">
      <path d={open ? "M2.5 3.8L5 6.3l2.5-2.5" : "M3.8 2.5L6.3 5 3.8 7.5"} />
    </svg>
  );
}

function Value({ value, depth }: { value: PauseValue; depth: number }) {
  const indent = { paddingLeft: 12 + depth * 14 };
  const row = (
    <>
      {value.ref !== null && <Chevron open={value.entries !== null} />}
      <span className={styles.name}>{value.name}</span>
      <span className={styles.value} data-changed={value.changed || undefined} title={value.full}>
        {value.value}
      </span>
    </>
  );
  return (
    <>
      {value.ref === null ? (
        <div className={styles.row} style={indent}>
          {row}
        </div>
      ) : (
        <button
          type="button"
          className={styles.row}
          style={indent}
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

/** "main.luau, line 392: attempt to perform arithmetic…", for a script held where it raised an error. */
function errorSaid(pause: Pause, tx: ReturnType<typeof useTx>): string | null {
  const top = pause.frames[0];
  if (pause.reason !== "error" || !pause.error || !top) return null;
  const words = errorWords(pause.error);
  const file = top.script.replace(/^.*\//, "");
  const line = top.line;
  return tx`${file}, line ${line}: ${words}`;
}

/** Under the call path, the stops this line came to earlier, each a press to its step (code frame 2). */
function StopsBefore({ pause }: { pause: Pause }) {
  const tx = useTx();
  const seen = useStopsSeen((s) => s.seen);
  const entities = useStudio((s) => s.entities);
  const before = stopsBefore(pause, seen).slice(0, 3);
  if (before.length === 0) return null;
  return (
    <div data-testid="studio-stops-before">
      <div className={clsx(styles.head, styles.beforeHead)}>{tx("Stopped at this line before")}</div>
      {before.map((stop) => {
        const step = grouped(stop.step);
        const thing = entities.find((e) => e.id === stop.entity)?.name ?? stop.entity;
        return (
          <button
            key={stop.step}
            type="button"
            className={styles.row}
            onClick={() => void executeAction("studio.game.seek", stop.step)}
          >
            <span className={styles.name}>{thing ? tx`step ${step}, for ${thing}` : tx`step ${step}`}</span>
            <span className={clsx(styles.value, styles.quiet)}>{clock(stop.step)}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The panel's columns: the call path, the values, and the watches (`watches`, given by their owner). */
export function StopPanel({ pause, watches }: { pause: Pause; watches?: React.ReactNode }) {
  const tx = useTx();
  const shown = pause.frames[pause.frame];
  const named = shown?.name || shown?.script || "";
  const said = errorSaid(pause, tx);
  return (
    <div className={styles.panel} role="region" aria-label={tx("Stopped")} data-said={said ? "" : undefined}>
      {/* A script that raised an error says what went wrong first, as the frame of a stop does
          ("hero.luau, line 14: state.speed has no value…"): the code alone says nothing. */}
      {said && (
        <p className={styles.said} data-testid="studio-stop-error">
          {said}
        </p>
      )}
      <div className={styles.column}>
        <div className={styles.head}>{tx("Call path")}</div>
        {pause.frames.map((frame, i) => {
          const caller = frame.name || frame.script;
          return (
            <button
              key={`${i}:${frame.script}:${frame.line}`}
              type="button"
              className={styles.row}
              aria-selected={i === pause.frame}
              onClick={() => void executeAction("studio.pause.frame", i)}
            >
              <span className={styles.name}>{i === 0 ? caller : tx`called by ${caller}`}</span>
              <span className={clsx(styles.value, styles.quiet)}>{place(frame)}</span>
            </button>
          );
        })}
        <div className={styles.row}>
          <span className={styles.name}>{tx("called by the engine")}</span>
          <span className={clsx(styles.value, styles.quiet)}>{tx`step ${pause.step}`}</span>
        </div>
        <StopsBefore pause={pause} />
      </div>
      <div className={styles.column}>
        <div className={styles.head}>{tx`Values in ${named}`}</div>
        {pause.values.map((value) => (
          <Value key={value.name} value={value} depth={0} />
        ))}
      </div>
      {/* The watches' head on one line with the other two: none of the card's line above it. */}
      <div className={clsx(styles.column, styles.watchColumn)}>{watches}</div>
    </div>
  );
}

/** Over the picture while a script is held: the thing it ran for, outlined in red, named, and said. */
export function PauseMarks({ tag = true }: { tag?: boolean }) {
  const tx = useTx();
  const entity = usePause((s) => s.pause?.entity ?? null);
  const entities = useStudio((s) => s.entities);
  const its = entity ? entities.find((e) => e.id === entity || e.name === entity) : null;
  const box = useBoxOf(its?.id ?? null);
  if (!its) return null;
  const name = its.name ?? its.id;
  return (
    <>
      {box && (
        <>
          <span
            className={styles.ring}
            data-held-for={its.id}
            style={{ left: `${box.left}%`, top: `${box.top}%`, width: `${box.width}%`, height: `${box.height}%` }}
          />
          <span className={clsx(kit.name, styles.thing)} style={{ left: `${box.left}%`, top: `${box.top}%` }}>
            {name}
          </span>
        </>
      )}
      {tag && (
        <div className={clsx(kit.tag, styles.tag)} data-testid="studio-held-for">
          {tx("The script was running for")} <b className={styles.tagName}>{name}</b>
        </div>
      )}
    </>
  );
}

/** The key an action is bound to, for its title. */
function keyOf(action: string): string {
  return bindingsFor(action)
    .map((binding) => formatBinding(binding))
    .join("  ");
}

/** In the transport while a script is held: the next line, into the call, out to the caller. */
export function StopKeys() {
  const tx = useTx();
  useKeymap();
  const keys: { how: "over" | "into" | "out"; icon: "over" | "into" | "out"; label: string }[] = [
    { how: "over", icon: "over", label: tx("Next line") },
    { how: "into", icon: "into", label: tx("Into the call") },
    { how: "out", icon: "out", label: tx("Out to the caller") },
  ];
  return (
    <>
      <span className={styles.sep} aria-hidden="true" />
      {keys.map(({ how, icon, label }) => {
        const key = keyOf(`studio.pause.${how}`);
        return (
          <button
            key={how}
            type="button"
            className={keyStyle}
            aria-label={label}
            title={key ? `${label}  ${key}` : label}
            onClick={() => void executeAction(`studio.pause.${how}`)}
          >
            <Icon name={icon} />
          </button>
        );
      })}
    </>
  );
}

/**
 * Whether Ask folds to its mark: when the stop's words and Ask's whole width would not fit in
 * the room the dock's line has for them both. Measured as the dock changes width.
 */
function useAskFolds(words: string) {
  const lineRef = useRef<HTMLSpanElement>(null);
  const askRef = useRef<HTMLButtonElement>(null);
  const whole = useRef(0);
  const [folded, setFolded] = useState(false);
  useLayoutEffect(() => {
    const line = lineRef.current;
    const ask = askRef.current;
    const end = line?.parentElement;
    if (!line || !ask || !end) return;
    const fit = () => {
      if (!folded) whole.current = ask.offsetWidth;
      // The room left in the dock's end beside what stands there now.
      const kids = [...end.children].map((el) => el.getBoundingClientRect()).filter((b) => b.width > 0);
      const used = kids.length ? Math.max(...kids.map((b) => b.right)) - Math.min(...kids.map((b) => b.left)) : 0;
      const free = Math.max(0, end.clientWidth - used);
      const room = line.clientWidth + ask.offsetWidth + free;
      setFolded(line.scrollWidth + whole.current > room + 0.5);
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(end);
    return () => watch.disconnect();
  }, [folded, words]);
  return { lineRef, askRef, folded };
}

/**
 * The dock line's words while a script is held: where, the engine, the step that waits; and Ask.
 * In the Game layout the line is the frame's sentence ("Stopped at slime.luau:18:9 · engine r72 ·
 * the rest of step 257 waits", time frame 5); beside the code the caret's place leads it, in mono.
 */
export function StopLine({ pause, revision }: { pause: Pause; revision: string | null }) {
  const tx = useTx();
  const top = pause.frames[0];
  const step = pause.step;
  const code = useStudioLayout((s) => s.layout === "code");
  // In Code the caret's place stands before these words: on the stopped line it is the place.
  const placed = useEditorStatus(
    (s) =>
      useStudioLayout.getState().layout === "code" &&
      s.status?.path === top?.file &&
      s.status?.line === (top?.line ?? 0) - 1,
  );
  const engine = revision ? tx`engine ${revision}` : tx("engine");
  const waits = tx`the rest of step ${step} waits`;
  // The Game layout's sentence: the frame's "slime.luau:18:9"; with no column from the engine, "demo.luau:18".
  const where = top ? `${top.script}:${stopPlace(top) ?? top.line}` : null;
  const rest = [where ? tx`at ${where}` : null, engine, waits].filter(Boolean).join(" · ");
  // Beside the code, the frame's "18:9": the line and column; with no column from the engine, "line 18".
  const at = top && !placed ? (stopPlace(top) ?? tx`line ${top.line}`) : null;
  const words = code ? [at, engine, waits].filter(Boolean).join(" · ") : `${tx("Stopped")} ${rest}`;
  const { lineRef, askRef, folded } = useAskFolds(words);
  return (
    <>
      {/* The dock's room is the tabs' first: cut short, the words are whole on hover. */}
      {code ? (
        <span ref={lineRef} className={styles.line} data-testid="studio-stop-line" title={words}>
          {words}
        </span>
      ) : (
        <span ref={lineRef} className={record.line} data-testid="studio-stop-line" title={words}>
          <b>{tx("Stopped")}</b> {rest}
        </span>
      )}
      {/* Ask gives way first: where the words would be cut it folds to its mark, its words its title. */}
      <button
        ref={askRef}
        type="button"
        className={clsx(kit.btn, kit.quiet, styles.ask)}
        data-folded={folded ? "" : undefined}
        aria-label={tx("Ask about this stop")}
        title={tx("Ask the agent about this stop")}
        onClick={() => void executeAction("studio.pause.ask")}
      >
        {folded ? <Icon name="why" /> : tx("Ask about this stop")}
      </button>
    </>
  );
}

/** "Stopped at demo.luau:18", in the catalog's words. */
/** At the right of the transport while a script is held: where, after a small square of the failure colour. */
export function StoppedAt({ pause }: { pause: Pause }) {
  const tx = useTx();
  const top = pause.frames[0];
  if (!top) return null;
  const where = place(top);
  return (
    <span className={styles.at} role="status" data-stopped-at="">
      <span className={styles.square} aria-hidden="true" />
      {/* In a narrow transport (the game beside the code) the place alone, never cut. One span,
          so the gap stands only after the square. */}
      <span>
        <span className={styles.atWords}>{tx("Stopped at")} </span>
        {where}
      </span>
    </span>
  );
}
