/**
 * The fields of the export's inspector that write the game's project file: a text that is set
 * when it is left, and the frame's size (`[window] size`, "W 960 H 540"), each one undoable
 * step through the engine door, the engine's own value shown in the field's ink when the file
 * names none; a section and a row of that inspector, and The folder's files by what they cost.
 */
import clsx from "clsx";
import { useEffect, useState, type ReactNode } from "react";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { useTx } from "@/platform/i18n";
import { call, commands, type EngineExportGroup, type EngineWindowSize } from "@/platform/ipc";
import { setWindowSize } from "./exportWindow";
import { T } from "@/ui";
import { size, useShip, type Target } from "./ship";
import { useStudio } from "./store";
import { useTrial } from "./trial";
import styles from "./ExportView.module.css";

/** A text of the page, set when it is left or Enter is pressed; empty takes the setting out. Give it `key={value}`. */
export function PageText({
  label,
  value,
  placeholder,
  mono,
  bare,
  onSet,
}: {
  label: string;
  value: string;
  placeholder: string;
  mono?: boolean;
  /** Inside a box of its own (after a prefix): no border of its own. */
  bare?: boolean;
  onSet: (value: string | null) => void;
}) {
  // Keyed by its value: a value set from elsewhere (an undo) starts it afresh.
  const [text, setText] = useState(value);
  const set = () => {
    const now = text.trim();
    if (now !== value) onSet(now === "" ? null : now);
  };
  return (
    <input
      className={clsx(bare ? styles.pageBare : styles.pageInput, mono && styles.pageMono)}
      value={text}
      placeholder={placeholder}
      aria-label={label}
      spellCheck={false}
      onChange={(e) => setText(e.currentTarget.value)}
      onBlur={set}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setText(value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/**
 * The game's frame size as the project file says it, read again after each change: its own, a
 * step undone or redone (the stack's counts move), and any other write of the game's files (an
 * agent's edit, one made by hand). The boxes show the file, not what was last typed.
 */
function useWindowSize(): [EngineWindowSize | null, () => void] {
  const project = useStudio((s) => s.project);
  const stack = useTrial((s) => `${s.undo}:${s.redo}`);
  const changed = useShip((s) => s.changedAt);
  const [read, setRead] = useState<{ project: string; size: EngineWindowSize | null; n: number } | null>(null);
  const [asks, setAsks] = useState(0);
  useEffect(() => {
    if (!project) return;
    let current = true;
    void call(commands.engineWindowSize())
      .then((size) => current && setRead({ project, size, n: asks }))
      .catch(() => current && setRead({ project, size: null, n: asks }));
    return () => {
      current = false;
    };
  }, [project, asks, stack, changed]);
  return [read?.project === project ? read.size : null, () => setAsks((n) => n + 1)];
}

/** "W 960 H 540": the frame's two sides, each in a box with its letter, as the frame draws them. */
export function WindowSizeField() {
  const tx = useTx();
  const [size, again] = useWindowSize();
  if (!size) return null;
  // The engine's own size is a value like any, in the field's ink; its title says whose it is.
  const shown = (side: number) => String(side);
  const whose = size.written ? undefined : tx("The engine's own size; type to set it in game.toml");
  const set = (width: string | null, height: string | null) => {
    // Both sides or neither: one left empty takes the size out, the engine's own again.
    const w = Number(width ?? NaN);
    const h = Number(height ?? NaN);
    const next = width === null || height === null ? null : ([w, h] as [number, number]);
    if (next && !(Number.isInteger(w) && Number.isInteger(h))) return;
    void setWindowSize(next).then(again);
  };
  const side = (letter: string, label: string, value: number, other: () => string | null, first: boolean) => (
    <label className={clsx(styles.pageInput, styles.pageBox, styles.sizeBox)} title={whose}>
      <span className={styles.pageHash}>{letter}</span>
      <PageText
        key={`${size.written}:${value}`}
        label={label}
        mono
        bare
        value={shown(value)}
        placeholder={String(value)}
        onSet={(typed) => (first ? set(typed, other()) : set(other(), typed))}
      />
    </label>
  );
  // A side left alone keeps what it shows: the file's, or the engine's own.
  const width = () => String(size.width);
  const height = () => String(size.height);
  return (
    <span className={styles.sizeField}>
      {side("W", tx("Width"), size.width, height, true)}
      {side("H", tx("Height"), size.height, width, false)}
    </span>
  );
}

/** A section of the target's inspector: its name, a value at the right, its rows; folded on a press. */
export function Section({
  title,
  value,
  folded = false,
  children,
}: {
  title: string;
  value?: string | null;
  folded?: boolean;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(!folded);
  return (
    <section className={styles.section} aria-label={title}>
      <button type="button" className={styles.sectionHead} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={open ? "cd" : "cr"} small />
        <b>{title}</b>
        <span className={kit.grow} />
        {value && <span className={styles.sectionValue}>{value}</span>}
      </button>
      {open && children && <div className={styles.sectionBody}>{children}</div>}
    </section>
  );
}

/** One row of a section: its name and its value; `words` for a value said in a sentence, not counted. */
export function Field({ name, words, children }: { name: string; words?: boolean; children: ReactNode }) {
  return (
    <div className={styles.field}>
      <span className={styles.fieldName}>{name}</span>
      <span className={clsx(styles.fieldValue, words && styles.fieldWords)}>{children}</span>
    </div>
  );
}

/** The files under `prefix` in a group: how many, and their sizes added up. */
export function under(group: EngineExportGroup | undefined, test: (path: string) => boolean) {
  const files = group?.files.filter((f) => test(f.path)) ?? [];
  return {
    files,
    bytes: files.reduce((sum, f) => sum + f.bytes, 0),
    gzip: files.reduce((sum, f) => sum + (f.gzip ?? 0), 0),
  };
}

/** What the export copies of the game, as the engine counts it, the largest first with its share. */
export function TheFolder({ target }: { target: Target }) {
  const tx = useTx();
  const costs = useShip((s) => s.costs);
  const run = useShip((s) => s.exports[target]);
  const group = run?.result?.exported ? run.result.groups[0] : undefined;
  const written = group?.bytes ?? null;
  const count = group?.files.length ?? null;
  const value =
    written !== null && count !== null
      ? count === 1
        ? tx`${size(written)} as written · 1 file`
        : tx`${size(written)} as written · ${count} files`
      : costs
        ? tx`your game: ${size(costs.bytes)} as written`
        : null;
  // The engine's own count of the game's files; what an export wrote adds the players to it.
  const rows = costs ? [...costs.files].sort((a, b) => b.bytes - a.bytes) : [];
  const most = rows[0]?.bytes ?? 1;
  return (
    <Section title={tx("The folder")} value={value} folded>
      {costs ? (
        <div className={styles.costs} role="list" aria-label={tx("What the game's files cost")}>
          {rows.map((file) => (
            <div key={file.path} className={styles.cost} role="listitem" title={file.hint ?? undefined}>
              <span className={styles.mono}>{file.path}</span>
              <span className={styles.costBar}>
                <span style={{ width: `${Math.max(2, (file.bytes / most) * 100)}%` }} />
              </span>
              <span className={styles.mono}>{size(file.bytes)}</span>
            </div>
          ))}
          {rows.some((file) => file.hint) && (
            <p className={styles.costNote}>
              <T>What could be smaller is an estimate of the engine's; nothing was changed.</T>
            </p>
          )}
        </div>
      ) : (
        <p className={styles.costNote}>
          <T>This engine does not count what each file costs.</T>
        </p>
      )}
    </Section>
  );
}
