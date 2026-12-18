/**
 * The game's `[tuning]` numbers in its card (rest frame 4), as the engine's door answers them.
 * A row a number: its name as a script writes it and its value as it runs. Dragging the name or
 * the value scrubs it and the game takes it at once; the arrow keys move it a notch, and the
 * value pressed is typed over. A number that runs at another value than the project file has
 * carries the frame's mark and says what the file has; one line names those and writes them
 * ("Write it": one step of the undo stack). "Why?" says where the file writes a number, when
 * it was set and which line of a script reads it. What the engine refuses is said in its words.
 */
import clsx from "clsx";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import { Place, SectionHead, useProjectFile } from "./GameSection";
import { whenLeft } from "./focus";
import { PathAheadLine } from "./PathAheadView";
import { numberText, useGame } from "./gameSaid";
import { ahead, isAhead, moved, notch, rangeText, useTuning, type Tuned } from "./tuning";
import own from "./GameCard.module.css";
import styles from "./Studio.module.css";

/** A drag moves the number one notch every this many pixels, as the frame's does. */
const NOTCH_PX = 4;

const set = (name: string, value: number) => void executeAction("studio.tuning.set", { name, value });

/** The numbers of `[tuning]` as they run, and the line that says whether the project file has them. */
export function Tuning({ tuning }: { tuning: readonly Tuned[] }) {
  const tx = useTx();
  const open = useGame((s) => s.open.tuning ?? false);
  const refused = useTuning((s) => s.refused);
  const writing = useTuning((s) => s.writing);
  const file = useProjectFile();
  const count = tuning.length;
  const unwritten = ahead(tuning);
  const one = unwritten[0]?.name ?? "";
  const many = unwritten.length;
  return (
    <div role="group" className={styles.part} aria-label={tx("Tuning")}>
      <SectionHead
        name="tuning"
        title={tx("Tuning")}
        sum={
          count === 0
            ? tx("no numbers")
            : `${count === 1 ? tx("1 number") : tx`${count} numbers`} · ${tx("tuning.NAME in a script")}`
        }
      />
      {open && count === 0 && <p className={styles.partEmpty}>{tx`${file} has no [tuning] table.`}</p>}
      {open && count > 0 && (
        <>
          <div className={own.rows}>
            {tuning.map((t) => (
              <TuningRow key={t.name} tuned={t} refused={refused?.name === t.name ? refused.text : null} />
            ))}
          </div>
          <PathAheadLine />
          <div className={own.line} data-testid="studio-tuning-line" data-ahead={many || undefined}>
            {many === 0 ? (
              <>
                <Icon name="okc" small className={own.ok} />
                <span>{tx`${file} has every number as it runs`}</span>
              </>
            ) : (
              <>
                <span>
                  {many === 1 ? tx`${one} is not yet in ${file}` : tx`${many} numbers are not yet in ${file}`}
                </span>
                <button
                  type="button"
                  className={own.go}
                  disabled={writing}
                  title={tx`Write [tuning] as it runs to ${file}, as one undo step`}
                  onClick={() => void executeAction("studio.tuning.write")}
                >
                  {many === 1 ? tx("Write it") : tx("Write them")}
                </button>
              </>
            )}
          </div>
          {refused && refused.name === null && (
            <p className={own.refused} role="alert" data-testid="studio-tuning-refused">
              {refused.text}
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** What a person typed as a number; null when it is none. A real minus is read as one. */
export function typedNumber(text: string): number | null {
  const plain = text.trim().replace("−", "-");
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(plain)) return null;
  return Number(plain);
}

/** One number: its name as a script writes it, its value as it runs, and "Why?". */
export function TuningRow({
  tuned,
  refused,
  title,
}: {
  tuned: Tuned;
  refused: string | null;
  /** The name in a person's words, as a part's row reads ("Speed"); left out, as the script writes it. */
  title?: string;
}) {
  const tx = useTx();
  const asked = useGame((s) => (s.why?.name === tuned.name ? s.why : null));
  const file = useProjectFile();
  const [typing, setTyping] = useState(false);
  const drag = useRef<{ x: number; from: number; notches: number; went: boolean; onValue: boolean } | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const name = tuned.name;
  const changed = isAhead(tuned);
  const range = rangeText(tuned, numberText);
  const fileValue = tuned.file === null ? null : numberText(tuned.file);
  const says = [
    changed
      ? fileValue === null
        ? tx`Set while the game runs: ${file} does not write it`
        : tx`Set while the game runs: ${file} has ${fileValue}`
      : null,
    range,
    tuned.step ? tx`in steps of ${numberText(tuned.step)}` : null,
  ].filter(Boolean);

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    const on = e.target as HTMLElement;
    if (e.button !== 0 || typing || on.closest("button")) return;
    drag.current = {
      x: e.clientX,
      from: tuned.value,
      notches: 0,
      went: false,
      onValue: box.current?.contains(on) ?? false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const notches = Math.round((e.clientX - d.x) / NOTCH_PX);
    if (notches === d.notches) return;
    d.notches = notches;
    d.went = true;
    const to = moved(tuned, d.from, notches);
    if (to !== tuned.value) set(name, to);
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.went) return;
    // Pressed and not dragged: the value is typed over, the name gives the value the keyboard.
    if (d.onValue) setTyping(true);
    else box.current?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (typing) return;
    const by = e.shiftKey ? 10 : 1;
    if (e.key === "ArrowUp" || e.key === "ArrowRight") set(name, moved(tuned, tuned.value, by));
    else if (e.key === "ArrowDown" || e.key === "ArrowLeft") set(name, moved(tuned, tuned.value, -by));
    else if (e.key === "Enter" || e.key === "F2") setTyping(true);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <>
      <div
        className={clsx(styles.kv, own.scrub)}
        data-tuning={name}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => (drag.current = null)}
      >
        <span className={title ? clsx(styles.kvName, own.titled) : own.name}>{title ?? name}</span>
        <span className={styles.kvValue}>
          <span
            ref={box}
            className={own.value}
            role="spinbutton"
            tabIndex={typing ? -1 : 0}
            aria-label={`tuning.${name}`}
            aria-valuenow={tuned.value}
            aria-valuemin={tuned.min ?? undefined}
            aria-valuemax={tuned.max ?? undefined}
            aria-valuetext={numberText(tuned.value)}
            aria-invalid={refused !== null || undefined}
            data-changed={changed || undefined}
            data-typing={typing || undefined}
            title={says.length ? says.join(" · ") : undefined}
            onKeyDown={onKey}
          >
            {typing ? (
              <TypedValue
                tuned={tuned}
                done={(value) => {
                  setTyping(false);
                  if (value !== null && value !== tuned.value) set(name, value);
                  box.current?.focus();
                }}
              />
            ) : (
              <span className={own.digits}>{numberText(tuned.value)}</span>
            )}
          </span>
        </span>
        <button
          type="button"
          className={styles.kvWhy}
          data-changed={changed || undefined}
          aria-expanded={asked !== null}
          aria-label={tx`Why is ${name} so?`}
          onClick={() => void executeAction("studio.tuning.why", { name })}
        >
          {tx("Why?")}
        </button>
      </div>
      {refused && (
        <p className={own.refused} role="alert" data-testid="studio-tuning-refused">
          {refused}
        </p>
      )}
      {asked && <TuningWhy tuned={tuned} />}
    </>
  );
}

/** The value being typed over: Enter or leaving it sets it, Escape leaves it as it was. */
function TypedValue({ tuned, done }: { tuned: Tuned; done: (value: number | null) => void }) {
  const [text, setText] = useState(String(tuned.value));
  const over = useRef(false);
  const end = (value: number | null) => {
    if (over.current) return;
    over.current = true;
    done(value);
  };
  const field = useRef<HTMLInputElement>(null);
  const begun = useRef(false);
  useEffect(() => {
    // Before the workbench's own keys, which take Escape for the editor.
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || document.activeElement !== field.current || over.current) return;
      e.preventDefault();
      e.stopPropagation();
      over.current = true;
      done(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [done]);
  return (
    <input
      ref={field}
      className={own.typed}
      aria-label={`tuning.${tuned.name}`}
      inputMode="decimal"
      spellCheck={false}
      autoFocus
      value={text}
      step={notch(tuned)}
      onFocus={(e) => {
        // The first focus selects the value to type over; one handed back keeps the caret.
        if (!begun.current) e.currentTarget.select();
        begun.current = true;
      }}
      onChange={(e) => setText(e.currentTarget.value)}
      onBlur={(e) => whenLeft(e.currentTarget, () => end(typedNumber(text)))}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Enter") end(typedNumber(text));
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    />
  );
}

/** "Why?" of a tuning number, hung under its row: its value, where it is set, which lines read it, and when a change applies. */
export function TuningWhy({ tuned }: { tuned: Tuned }) {
  const tx = useTx();
  const why = useGame((s) => s.why);
  const mine = useTuning((s) => s.mine.includes(tuned.name));
  const file = useProjectFile();
  const changed = isAhead(tuned);
  const name = tuned.name;
  const at = tuned.setAt;
  const reads = why?.uses?.filter((use) => use.how === "tuning") ?? null;
  const written =
    tuned.line !== null ? { file, line: tuned.line } : (why?.uses?.find((use) => use.how === "project") ?? null);
  const fileValue = tuned.file === null ? null : numberText(tuned.file);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") void executeAction("studio.tuning.whyClose");
    };
    // Before the workbench's own keys, which take Escape for the editor.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  return (
    <section className={styles.whyCardUnder} data-testid="studio-tuning-why" aria-label={tx("Why?")}>
      <div className={styles.whyCardHead}>
        <span className={styles.whyCardTitle}>
          <b className={styles.whyCardName}>tuning.{name}</b> {tx("is")}{" "}
          <b className={styles.whyCardName}>{numberText(tuned.value)}</b>
        </span>
        <span className={styles.whyCardStep}>
          {changed ? (at !== null ? tx`since step ${at}` : tx("set while it runs")) : tx`from ${file}`}
        </span>
        <button
          type="button"
          className={styles.whyCardClose}
          aria-label={tx("Close")}
          title={tx("Close  Esc")}
          onClick={() => void executeAction("studio.tuning.whyClose")}
        >
          <Icon name="x" />
        </button>
      </div>
      {why?.problem && (
        <p className={styles.whyCardNote} role="alert">
          {why.problem}
        </p>
      )}
      <div className={styles.whyCardRows}>
        <div className={styles.whyCardRow} data-why="set">
          <span className={styles.whyCardLabel}>{tx("Set by")}</span>
          <span className={styles.whyCardSays}>
            {changed && (
              <>
                {at === null
                  ? tx("tuning.set, while the game ran.")
                  : mine
                    ? tx`you at step ${at}, while the game ran.`
                    : tx`tuning.set at step ${at}, while the game ran.`}{" "}
              </>
            )}
            {written ? <Place file={written.file} line={written.line} /> : file}
            {changed &&
              (fileValue === null ? (
                <> {tx("does not write it.")}</>
              ) : (
                <>
                  {" "}
                  {tx("has")} <b className={styles.whyCardName}>{fileValue}</b>.
                </>
              ))}
          </span>
        </div>
        <div className={styles.whyCardRow} data-why="read">
          <span className={styles.whyCardLabel}>{tx("Read by")}</span>
          <span className={styles.whyCardSays}>
            {reads === null
              ? tx("Asking the engine…")
              : reads.length === 0
                ? tx("No script reads it.")
                : reads.map((use, i) => (
                    <span key={`${use.file}:${use.line}`}>
                      {i > 0 && ", "}
                      <Place file={use.file} line={use.line} />
                    </span>
                  ))}
          </span>
        </div>
        <div className={styles.whyCardRow} data-why="applies">
          <span className={styles.whyCardLabel}>{tx("Applies")}</span>
          <span className={styles.whyCardSays}>
            {changed
              ? tx(
                  "now. A copy a script kept in a local when it loaded keeps the old value until the game loads again.",
                )
              : tx("as written.")}
          </span>
        </div>
      </div>
    </section>
  );
}
