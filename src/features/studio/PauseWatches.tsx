/**
 * The stop's Watches column, as the Code plate draws it: a head with + to add a watch, one
 * row a watch (the expression whole in mono, what it gives at the row's right edge, the
 * engine's words when it fails), and the field to watch another. A row is edited in place:
 * pressed, its expression becomes the field; emptied and Enter, or Delete on the row, lets it
 * go. Pointed at, a row that reads one field of a thing offers Why? at its end, as values do
 * everywhere.
 */
import { useRef, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { usePauseWatches, watchedField } from "./stopWatches";
import styles from "./Pause.module.css";

export function PauseWatches() {
  const tx = useTx();
  const texts = usePauseWatches((s) => s.texts);
  const answers = usePauseWatches((s) => s.answers);
  const note = usePauseWatches((s) => s.note);
  const [text, setText] = useState("");
  /** The watch being edited in place, and what its field holds. */
  const [editing, setEditing] = useState<{ was: string; text: string } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const keep = (was: string, now: string) => {
    setEditing(null);
    if (now.trim() === was) return;
    void executeAction("studio.pause.unwatch", was);
    if (now.trim()) void executeAction("studio.pause.watch", now);
  };
  return (
    <div className={`${styles.rows} ${styles.watches}`} role="group" aria-label={tx("Watches")}>
      <div className={styles.head}>
        {tx("Watches")}
        <button
          type="button"
          className={styles.watchAdd}
          aria-label={tx("Watch a value")}
          title={tx("Watch a value")}
          onClick={() => field.current?.focus()}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 3.5v9M3.5 8h9" />
          </svg>
        </button>
      </div>
      {texts.map((name) => {
        const answer = answers[name];
        if (editing?.was === name) {
          return (
            <input
              key={name}
              className={styles.watchInput}
              value={editing.text}
              aria-label={tx`Edit the watch ${name}: empty, it goes`}
              spellCheck={false}
              autoComplete="off"
              data-studio-field=""
              autoFocus
              onChange={(e) => setEditing({ was: name, text: e.target.value })}
              onBlur={() => keep(name, editing.text)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  keep(name, editing.text);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setEditing(null);
                }
              }}
            />
          );
        }
        const shown = answer
          ? (answer.error ?? (answer.thing ? `${answer.value} · ${answer.thing}` : answer.value))
          : "…";
        return (
          <div
            key={name}
            className={styles.watchRow}
            data-watch={name}
            role="button"
            tabIndex={0}
            aria-label={tx`${name}: ${shown}. Press to edit it, Delete to stop watching it`}
            onClick={() => setEditing({ was: name, text: name })}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                setEditing({ was: name, text: name });
              } else if (e.key === "Delete" || e.key === "Backspace") {
                e.preventDefault();
                void executeAction("studio.pause.unwatch", name);
              }
            }}
          >
            <span className={styles.watchText}>{name}</span>
            <span
              className={answer?.error ? `${styles.watchValue} ${styles.failed}` : styles.watchValue}
              title={answer?.error ?? (answer ? `${answer.kind} · ${answer.full}` : undefined)}
            >
              {shown}
            </span>
            {watchedField(name) && (
              <button
                type="button"
                className={styles.watchWhy}
                onClick={(e) => {
                  e.stopPropagation();
                  void executeAction("studio.pause.why", name);
                }}
              >
                {tx("Why?")}
              </button>
            )}
          </div>
        );
      })}
      {/* One line of Luau: Enter keeps it as a watch. */}
      <input
        ref={field}
        className={styles.watchInput}
        value={text}
        placeholder={tx("Watch a value")}
        aria-label={tx("Watch a value: Luau where the script stands")}
        spellCheck={false}
        autoComplete="off"
        data-studio-field=""
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !text.trim()) return;
          e.preventDefault();
          void executeAction("studio.pause.watch", text);
          setText("");
        }}
      />
      {note && <p className={styles.note}>{note}</p>}
    </div>
  );
}
