/**
 * What the game's scripts keep between steps, as the engine answers it (`script.state`): each
 * script's `state` table as it was stored with the world at the end of the step the game is
 * at. Read only: the scripts write it. The engine answers for one step at a time, so what
 * changed is told against the answer read before this one, and named for the step that one
 * was of: "in this step" only when it was the step before.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { errorText } from "./model";

/** A value a script keeps: as JSON gives it, a list for a table with keys 1 to n. */
export type Kept = number | string | boolean | null | Kept[] | { [key: string]: Kept };

/** The scripts' tables as the engine answers them. */
export interface StateSaid {
  step: number;
  states: Record<string, { [key: string]: Kept } | Kept[]>;
}

/** One line of a script's card: a key, its value as a script would write it, and whether it changed. */
export interface StateRow {
  /** The script and the keys down to this one: what opens it, and what tells it from another. */
  path: string[];
  key: string;
  /** How deep in the script's table: 0 for its own keys. */
  depth: number;
  value: string;
  /** A table that opens in place; `open` when it is. */
  table: boolean;
  open: boolean;
  /** How many keys a table holds. */
  count: number | null;
  changed: boolean;
}

/** The longest table written on its key's own line; a longer one opens in place. */
const INLINE = 34;

const isTable = (value: Kept): value is Kept[] | { [key: string]: Kept } => typeof value === "object" && value !== null;
const entries = (table: Kept[] | { [key: string]: Kept }): [string, Kept][] =>
  Array.isArray(table) ? table.map((value, at) => [String(at + 1), value]) : Object.entries(table);

/** A value as a script would write it: text between quotes, a real minus, a table by what it holds. */
export function keptText(value: Kept): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") return String(Number(value.toFixed(6))).replace("-", "−");
  if (value === null) return "nil";
  if (typeof value !== "object") return String(value);
  if (Array.isArray(value)) return value.length ? `{ ${value.map(keptText).join(", ")} }` : "{}";
  const each = Object.entries(value);
  return each.length ? `{ ${each.map(([key, v]) => `${key} = ${keptText(v)}`).join(", ")} }` : "{}";
}

/** The mark of a row: its script and its keys. */
export const rowKey = (path: readonly string[]) => path.join("\u0000");

/**
 * The lines of one script's card: a key a line, a table under its key when it is open. A
 * small table of plain values inside another is written on its own line; any other says how
 * many keys it holds and opens in place. `before` is the same script's table as read before.
 */
export function stateRows(
  script: string,
  table: Kept[] | { [key: string]: Kept },
  before: Kept | undefined,
  open: Record<string, boolean>,
  from: string[] = [script],
): StateRow[] {
  const was = before !== undefined && isTable(before) ? Object.fromEntries(entries(before)) : null;
  return entries(table).flatMap(([key, value]): StateRow[] => {
    const path = [...from, key];
    const depth = from.length - 1;
    const changed = before !== undefined && JSON.stringify(was?.[key]) !== JSON.stringify(value);
    if (!isTable(value))
      return [{ path, key, depth, value: keptText(value), table: false, open: false, count: null, changed }];
    const held = entries(value);
    const written = keptText(value);
    const plain = held.every(([, v]) => !isTable(v));
    // Empty, or small and plain inside another table: said whole on its line.
    if (held.length === 0 || (depth > 0 && plain && written.length <= INLINE)) {
      return [{ path, key, depth, value: written, table: false, open: false, count: held.length, changed }];
    }
    const isOpen = open[rowKey(path)] ?? false;
    const row: StateRow = {
      path,
      key,
      depth,
      value: `{ ${held.length} }`,
      table: true,
      open: isOpen,
      count: held.length,
      changed,
    };
    return isOpen
      ? [row, ...stateRows(script, value, before === undefined ? undefined : (was?.[key] ?? null), open, path)]
      : [row];
  });
}

interface ScriptStateStore {
  said: StateSaid | null;
  /** The answer read before `said`, of an earlier step: what "changed" is told against. */
  before: StateSaid | null;
  problem: string | null;
  /** The engine has no `script.state` (E0412): it is older. */
  older: boolean;
  /** The tables opened in place, by `rowKey`. */
  open: Record<string, boolean>;
}

export const useScriptState = create<ScriptStateStore>(() => ({
  said: null,
  before: null,
  problem: null,
  older: false,
  open: {},
}));

/** What a new answer is told against: the one before it when that was of an earlier step, else what that one was told against. */
export function baseline(said: StateSaid | null, before: StateSaid | null, now: StateSaid): StateSaid | null {
  if (!said) return null;
  if (said.step < now.step) return said;
  // The same step read again keeps its baseline; a step gone back to has none: only what came before it would be one.
  return said.step === now.step ? before : null;
}

/** Asks the engine what the scripts keep now. */
export async function readScriptState(): Promise<void> {
  try {
    const now = JSON.parse(await call(commands.engineRead("script.state", "{}"))) as StateSaid;
    useScriptState.setState((s) => ({
      said: { step: now.step, states: now.states ?? {} },
      before: baseline(s.said, s.before, now),
      problem: null,
      older: false,
    }));
  } catch (e) {
    const said = errorText(e);
    if (said.startsWith("E0412")) useScriptState.setState({ said: null, before: null, problem: null, older: true });
    else useScriptState.setState({ problem: said });
  }
}

/** Opens a table in place, or shuts it. */
export function openKept(path: readonly string[], open?: boolean): void {
  const key = rowKey(path);
  useScriptState.setState((s) => ({ open: { ...s.open, [key]: open ?? !(s.open[key] ?? false) } }));
}
