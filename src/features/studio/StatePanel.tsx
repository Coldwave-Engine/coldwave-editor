/**
 * What scripts keep between steps, in the dock (rest frame 6): the State tab of the dock
 * line, and its panel over the lanes with one card a script, each key of its `state` table
 * on a line with its value at the right, as the engine stored it at the end of the step the
 * game is at (`script.state`). Read only: the scripts write it. It follows the game: read
 * again as the game steps, at most a few times a second. A table opens in place. What
 * changed since the answer before stands in the first ink, and the head counts it.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { useDock } from "./dock";
import { useStudioLayout } from "./layout";
import { readScriptState, rowKey, stateRows, useScriptState, type StateRow } from "./scriptState";
import { useStudio } from "./store";
import own from "./State.module.css";
import styles from "./Surface.module.css";

/** The state is read again at most this often while the game plays. */
const READ_MS = 400;

/** The State tab of the dock line: it opens the cards over the lanes, and shuts them again. */
export function StateTab() {
  const tx = useTx();
  const open = useDock((s) => s.panel === "state");
  const layout = useStudioLayout((s) => s.layout);
  return (
    <button
      type="button"
      className={styles.dockTab}
      aria-expanded={layout === "studio" ? open : undefined}
      data-on={open || undefined}
      onClick={() => void (open ? executeAction("studio.state.close") : executeAction("studio.state.show"))}
    >
      {tx("State")}
    </button>
  );
}

/** Every script's card, with the lines changed since the answer before counted. */
function useCards(): { script: string; keys: number; rows: StateRow[] }[] {
  const said = useScriptState((s) => s.said);
  const before = useScriptState((s) => s.before);
  const open = useScriptState((s) => s.open);
  if (!said) return [];
  return Object.entries(said.states).map(([script, table]) => ({
    script,
    keys: Array.isArray(table) ? table.length : Object.keys(table).length,
    rows: stateRows(script, table, before ? (before.states[script] ?? null) : undefined, open),
  }));
}

/** The cards of what scripts keep, over the lanes. */
export function StatePanel() {
  const tx = useTx();
  const said = useScriptState((s) => s.said);
  const before = useScriptState((s) => s.before);
  const problem = useScriptState((s) => s.problem);
  const older = useScriptState((s) => s.older);
  const step = useStudio((s) => s.step);
  const ready = useStudio((s) => s.phase === "ready");
  const last = useRef(0);
  // Read when it opens and as the game steps: at once when a read is due, else a moment later.
  useEffect(() => {
    if (!ready) return;
    const wait = Math.max(0, last.current + READ_MS - Date.now());
    const timer = setTimeout(() => {
      last.current = Date.now();
      void readScriptState();
    }, wait);
    return () => clearTimeout(timer);
  }, [ready, step]);
  // A card for each script that keeps something, as the frame draws them: one that keeps
  // nothing has nothing to show.
  const every = useCards();
  const cards = every.filter((card) => card.keys > 0);
  const changed = cards.reduce((n, card) => n + card.rows.filter((row) => row.changed).length, 0);
  const at = said?.step ?? 0;
  const since = before?.step ?? 0;
  // "In this step" only against the step before; else the step the answer before was of.
  const counted = !before
    ? null
    : since === at - 1
      ? changed === 0
        ? tx("nothing changed in this step")
        : tx`${changed} changed in this step`
      : changed === 0
        ? tx`nothing changed since step ${since}`
        : tx`${changed} changed since step ${since}`;
  return (
    <div className={own.state} data-testid="studio-state">
      <div className={own.head}>
        <b>{tx("State")}</b>
        {said && (
          <span className={own.about}>
            {tx`What scripts keep between steps, as stored at the end of step ${at}. Read only: the scripts write it.`}
          </span>
        )}
        <span className={kit.grow} />
        {counted && (
          <span className={own.counted} data-testid="studio-state-changed">
            {counted}
          </span>
        )}
        <button
          type="button"
          className={kit.ib}
          aria-label={tx("Close the state")}
          title={tx("Close the panel")}
          onClick={() => void executeAction("studio.state.close")}
        >
          <Icon name="x" small />
        </button>
      </div>
      {older ? (
        <p className={own.none}>{tx("This engine is older: it does not say what scripts keep")}</p>
      ) : !said ? (
        !problem && <p className={own.none}>{tx("Asking the engine…")}</p>
      ) : every.length === 0 ? (
        <p className={own.none}>{tx("The game has no script")}</p>
      ) : cards.length === 0 ? (
        <p className={own.none}>{tx("No script keeps anything yet")}</p>
      ) : (
        <div className={own.cards}>
          {cards.map((card) => (
            <div key={card.script} role="group" className={own.card} aria-label={tx`State of ${card.script}`}>
              <div className={own.cardHead}>
                <span className={own.script}>{card.script}</span>
                <span className={kit.grow} />
                <span className={own.keys}>{card.keys === 1 ? tx("1 key") : tx`${card.keys} keys`}</span>
              </div>
              <div className={own.rows}>
                {card.rows.map((row) => (
                  <Kept key={rowKey(row.path)} row={row} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {problem && (
        <p className={own.problem} role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

/** One key and its value; a table's line opens it in place. */
function Kept({ row }: { row: StateRow }) {
  const tx = useTx();
  const indent = { paddingLeft: row.depth * 14 };
  const count = row.count ?? 0;
  const held = row.count === null ? undefined : count === 1 ? tx("A table of 1 key") : tx`A table of ${count} keys`;
  if (!row.table) {
    return (
      <div className={own.row} data-changed={row.changed || undefined} style={indent}>
        <span className={own.key}>{row.key}</span>
        <span className={own.value} title={row.count === null ? row.value : held}>
          {row.value}
        </span>
      </div>
    );
  }
  return (
    <button
      type="button"
      className={own.row}
      data-table=""
      data-changed={row.changed || undefined}
      style={indent}
      aria-expanded={row.open}
      title={held}
      onClick={() => void executeAction("studio.state.table", { path: row.path, open: !row.open })}
    >
      <span className={own.key}>
        <Icon name={row.open ? "cd" : "cr"} small className={own.chevron} />
        {row.key}
      </span>
      <span className={own.value}>{row.value}</span>
    </button>
  );
}

/**
 * What the dock line says while the state is open: which command answered, and for which
 * step. Null while it is shut.
 */
export function useStateSay(): { what: ReactNode; kind: string; rest?: ReactNode } | null {
  const tx = useTx();
  const open = useDock((s) => s.panel === "state");
  const said = useScriptState((s) => s.said);
  if (!open) return null;
  const step = said?.step ?? 0;
  return {
    what: null,
    kind: "",
    rest: said ? (
      <span className={own.say}>
        <b className={own.sayName}>script.state</b> {tx`at step ${step}`}
        {" · "}
        {tx("follows the rail")}
      </span>
    ) : undefined,
  };
}
