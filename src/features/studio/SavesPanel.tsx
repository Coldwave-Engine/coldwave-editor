/**
 * The game's saves in the dock: every slot the engine lists (`save.list`), each value on a
 * row of its own that can be changed, and each slot emptied, both by the engine
 * (`save.set`). The list follows the game while it is open: read again as the game steps,
 * at most a few times a second, and always the engine's answer after a change.
 */
import clsx from "clsx";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { useStudioLayout } from "./layout";
import { useDock, toggleDock } from "./dock";
import {
  changedKey,
  type SavesTold as Told,
  parseSaveValue,
  pathText,
  readSaves,
  saveRows,
  useSaves,
  type SaveRow,
  type SaveValue,
} from "./saves";
import { Words } from "./Words";
import { useStudio } from "./store";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import own from "./Saves.module.css";
import styles from "./Surface.module.css";

/** Saves are read again at most this often while the game plays. */
const READ_MS = 400;

/** The Saves tab of the dock line: it opens the list over the lanes, and shuts it again. */
export function SavesTab() {
  const tx = useTx();
  const open = useDock((s) => s.panel === "saves");
  const layout = useStudioLayout((s) => s.layout);
  return (
    <button
      type="button"
      className={styles.dockTab}
      aria-expanded={layout === "studio" ? open : undefined}
      data-on={open || undefined}
      onClick={() => (open ? toggleDock("saves") : void executeAction("studio.saves.show"))}
    >
      {tx("Saves")}
    </button>
  );
}

/** The list of the game's saves, over the lanes. */
export function SavesPanel() {
  const tx = useTx();
  const saves = useSaves((s) => s.saves);
  const problem = useSaves((s) => s.problem);
  const older = useSaves((s) => s.older);
  const step = useStudio((s) => s.step);
  const ready = useStudio((s) => s.phase === "ready");
  const last = useRef(0);
  // Read when it opens and as the game steps: at once when a read is due, else a moment later.
  useEffect(() => {
    if (!ready) return;
    const wait = Math.max(0, last.current + READ_MS - Date.now());
    const timer = setTimeout(() => {
      last.current = Date.now();
      void readSaves();
    }, wait);
    return () => clearTimeout(timer);
  }, [ready, step]);
  const changed = useSaves((s) => s.changed);
  const cleared = useSaves((s) => s.cleared);
  // The engine's slots, and beside them each slot emptied here that the game has not written again.
  const listed = saves ? Object.entries(saves.slots) : [];
  const slots: [string, { [key: string]: SaveValue } | null][] = [
    ...listed,
    ...Object.keys(cleared)
      .filter((slot) => !saves?.slots[slot])
      .map((slot) => [slot, null] as [string, null]),
  ];
  return (
    <div className={own.saves} data-testid="studio-saves">
      <div className={own.savesHead}>
        <b>{tx("Saves")}</b>
        {saves && (
          <span className={own.savesPlace}>
            {saves.place === null
              ? tx("Kept while the game is open. Starting it again goes back to the saves its recording declares.")
              : tx`Kept in ${saves.place}.`}
          </span>
        )}
        <span className={kit.grow} />
        <button
          type="button"
          className={kit.ib}
          aria-label={tx("Close the saves")}
          title={tx("Close the panel")}
          onClick={() => void executeAction("studio.saves.close")}
        >
          <Icon name="x" small />
        </button>
      </div>
      {older ? (
        <p className={own.savesNone}>{tx("This engine is older: it does not say what the game saves")}</p>
      ) : saves && slots.length === 0 ? (
        <p className={own.savesNone}>{tx("The game has saved nothing")}</p>
      ) : (
        <div className={own.savesSlots}>
          {slots.map(([slot, table]) => {
            const rows = table ? saveRows(table) : [];
            const count = rows.length;
            return (
              <section key={slot} className={own.savesSlot} aria-label={tx`Save ${slot}`}>
                <div className={own.savesSlotHead}>
                  <span className={own.savesName}>{slot}</span>
                  <span className={own.savesCount}>
                    {!table ? tx("empty") : count === 1 ? tx("1 value") : tx`${count} values`}
                  </span>
                  <span className={kit.grow} />
                  {table ? (
                    <button
                      type="button"
                      className={clsx(kit.btn, kit.quiet, own.savesButton)}
                      title={tx`Empty this slot: save.get("${slot}") gets nil`}
                      onClick={() => void executeAction("studio.saves.clear", { slot })}
                    >
                      {tx("Clear")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={clsx(kit.btn, kit.quiet, own.savesButton)}
                      onClick={() => void executeAction("studio.saves.undoClear", { slot })}
                    >
                      {tx("Undo")}
                    </button>
                  )}
                </div>
                {table ? (
                  rows.map((row) => (
                    <SaveField
                      key={`${pathText(row.path)}=${String(row.value)}`}
                      slot={slot}
                      row={row}
                      changed={changed.includes(changedKey(slot, row.path))}
                    />
                  ))
                ) : (
                  <p className={own.savesEmpty}>
                    <Words text={tx`Empty. The game's \`save.get("${slot}")\` gets nil.`} />
                  </p>
                )}
              </section>
            );
          })}
        </div>
      )}
      {problem && (
        <p className={own.savesProblem} role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

/** One value of a save: its place in the slot, and the value, changed where it stands; marked once changed here. */
function SaveField({ slot, row, changed }: { slot: string; row: SaveRow; changed: boolean }) {
  const name = pathText(row.path);
  const shown = String(row.value);
  // The field starts again from the engine's value whenever that changes (its key says so).
  const [text, setText] = useState(shown);
  const send = (value: number | string | boolean) =>
    void executeAction("studio.saves.set", { slot, path: row.path, value });
  const commit = () => {
    const value = parseSaveValue(text, row.value);
    if (value === null || value === row.value) setText(shown);
    else send(value);
  };
  return (
    <div className={own.savesRow}>
      <span className={own.savesKey}>{name}</span>
      {typeof row.value === "boolean" ? (
        <button
          type="button"
          role="checkbox"
          className={own.savesCheck}
          aria-checked={row.value}
          aria-label={`${slot} ${name}`}
          data-changed={changed || undefined}
          onClick={() => send(!row.value)}
        >
          <Icon name="check" small />
        </button>
      ) : (
        <span className={own.savesValue} data-changed={changed || undefined}>
          <input
            value={text}
            aria-label={`${slot} ${name}`}
            spellCheck={false}
            inputMode={typeof row.value === "number" ? "decimal" : undefined}
            onChange={(e) => setText(e.currentTarget.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              if (e.key === "Escape") setText(shown);
            }}
          />
        </span>
      )}
    </div>
  );
}

/**
 * What the dock line says while the saves are open: what was just done to them, for a moment,
 * and at rest how many slots the engine listed and when. Null while they are shut.
 */
export function useSavesSay(): { what: ReactNode; kind: string; rest?: ReactNode } | null {
  const open = useDock((s) => s.panel === "saves");
  const told = useSaves((s) => s.told);
  const now = useSaves((s) => s.saves);
  if (!open) return null;
  return {
    what: told ? <SavesTold told={told} /> : null,
    kind: told ? `saves:${told.n}` : "",
    rest: now ? <SavesRest slots={Object.keys(now.slots).length} step={now.step} /> : undefined,
  };
}

/** What was just done to the saves: a value set, a slot emptied or put back. */
function SavesTold({ told }: { told: Told }) {
  const tx = useTx();
  if (told.kind === "set") {
    return (
      <span className={own.savesSay}>
        <b className={own.lastName}>{`save.set("${told.slot}")`}</b>
        {" · "}
        {tx`${told.key} is ${told.value}`}
        {" · "}
        {tx("written now; not in the recording")}
      </span>
    );
  }
  return (
    <span className={own.savesSay}>
      <b className={own.lastName}>{told.slot}</b>{" "}
      {told.kind === "emptied" ? tx("emptied · Undo puts it back") : tx("put back")}
    </span>
  );
}

/** While the saves are open: how many slots the engine listed, and at which step it was asked. */
function SavesRest({ slots, step }: { slots: number; step: number }) {
  const tx = useTx();
  return (
    <span className={own.savesSay}>
      <b className={own.lastName}>{slots === 1 ? tx("1 slot") : tx`${slots} slots`}</b>
      {" · "}
      {tx`read with save.list at step ${step}`}
    </span>
  );
}
