/**
 * What the game keeps between runs, as the engine answers it (`save.list`): every slot that
 * holds something, each a table of numbers, text, true and false, and tables of those. A
 * value is changed and a slot emptied by the engine too (`save.set`), as a script's own
 * save.set would; the list shown is always the engine's answer after it.
 *
 * Where the saves are kept is the engine's word as well (`place`): the editor's game keeps
 * them for this session only, so a restart goes back to the saves its recording declares.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { errorText } from "./model";

/** A value a save holds. */
export type SaveValue = number | string | boolean | SaveValue[] | { [key: string]: SaveValue };

/** The saves as the engine answers them. */
export interface Saves {
  step: number;
  /** The folder they are written to; null: they last as long as the game is open. */
  place: string | null;
  slots: Record<string, { [key: string]: SaveValue }>;
}

/** One value of a slot: where it is in the slot's table, and what it is. */
export interface SaveRow {
  /** Keys from the slot's table down; a number is a place in a list, from 0. */
  path: (string | number)[];
  value: number | string | boolean;
}

/** What was last done to the saves here, for the dock line: a value set, a slot emptied or put back. */
type Told = { kind: "set"; slot: string; key: string; value: string } | { kind: "emptied" | "back"; slot: string };
export type SavesTold = Told & { n: number };

interface SavesState {
  saves: Saves | null;
  /** The engine's refusal of the last read or change. */
  problem: string | null;
  /** The engine has no saves (E0412): it is older. */
  older: boolean;
  /** Values changed here, as `slot` and the value's path, so each is marked. */
  changed: string[];
  /** Slots emptied here, with what they held, so Undo can have the engine write it back. */
  cleared: Record<string, { [key: string]: SaveValue }>;
  told: SavesTold | null;
}

export const useSaves = create<SavesState>(() => ({
  saves: null,
  problem: null,
  older: false,
  changed: [],
  cleared: {},
  told: null,
}));

/** The mark of a changed value: its slot and its path. */
export function changedKey(slot: string, path: (string | number)[]): string {
  return `${slot}\u0000${pathText(path)}`;
}

function tell(told: Told): void {
  useSaves.setState((s) => ({ told: { ...told, n: (s.told?.n ?? 0) + 1 } }));
}

/** Asks the engine for the saves now. */
export async function readSaves(): Promise<void> {
  try {
    const saves = JSON.parse(await call(commands.engineRead("save.list", "{}"))) as Saves;
    useSaves.setState({ saves, problem: null, older: false });
  } catch (e) {
    const said = errorText(e);
    if (said.startsWith("E0412")) useSaves.setState({ saves: null, problem: null, older: true });
    else useSaves.setState({ problem: said });
  }
}

/** Every value of a slot, in the order its table has them; a table's own rows follow its name. */
export function saveRows(table: { [key: string]: SaveValue } | SaveValue[], from: (string | number)[] = []): SaveRow[] {
  const entries: [string | number, SaveValue][] = Array.isArray(table)
    ? table.map((value, at) => [at, value])
    : Object.entries(table);
  return entries.flatMap(([key, value]) =>
    typeof value === "object" && value !== null ? saveRows(value, [...from, key]) : [{ path: [...from, key], value }],
  );
}

/** How a path reads, as a script would write it: `keys[1]` (a Luau list counts from 1), `profile.best`. */
export function pathText(path: (string | number)[]): string {
  return path.map((key, at) => (typeof key === "number" ? `[${key + 1}]` : at === 0 ? key : `.${key}`)).join("");
}

/** The slot's table with the value at `path` replaced; the rest as it was. */
export function withValue(table: SaveValue, path: (string | number)[], value: SaveValue): SaveValue {
  const [key, ...rest] = path;
  if (key === undefined) return value;
  if (Array.isArray(table) && typeof key === "number") {
    return table.map((item, at) => (at === key ? withValue(item, rest, value) : item));
  }
  if (typeof table === "object" && table !== null && !Array.isArray(table)) {
    return { ...table, [key]: withValue(table[key as string] ?? {}, rest, value) };
  }
  return table;
}

/** Text typed for a value, read as the kind of value it replaces; null when it is not one. */
export function parseSaveValue(text: string, like: number | string | boolean): number | string | boolean | null {
  if (typeof like === "string") return text;
  if (typeof like === "boolean") return text === "true" ? true : text === "false" ? false : null;
  const number = Number(text.trim());
  return text.trim() !== "" && Number.isFinite(number) ? number : null;
}

async function sent(slot: string, data: SaveValue | null): Promise<boolean> {
  try {
    const saves = JSON.parse(
      await call(commands.engineSaveSet(slot, data === null ? null : JSON.stringify(data))),
    ) as Saves;
    useSaves.setState({ saves, problem: null });
    return true;
  } catch (e) {
    useSaves.setState({ problem: errorText(e) });
    return false;
  }
}

/** Changes one value of a slot through the engine; its refusal is said under the list. */
export async function setSaveValue(slot: string, path: (string | number)[], value: SaveValue): Promise<boolean> {
  const table = useSaves.getState().saves?.slots[slot];
  if (!table) return false;
  if (!(await sent(slot, withValue(table, path, value)))) return false;
  const key = changedKey(slot, path);
  useSaves.setState((s) => ({ changed: s.changed.includes(key) ? s.changed : [...s.changed, key] }));
  tell({ kind: "set", slot, key: pathText(path), value: String(value) });
  return true;
}

/** Empties a slot through the engine; what it held is kept here for Undo. */
export async function clearSave(slot: string): Promise<boolean> {
  const table = useSaves.getState().saves?.slots[slot];
  if (!(await sent(slot, null))) return false;
  if (table) useSaves.setState((s) => ({ cleared: { ...s.cleared, [slot]: table } }));
  tell({ kind: "emptied", slot });
  return true;
}

/** Has the engine write back what an emptied slot held. */
export async function undoClear(slot: string): Promise<boolean> {
  const table = useSaves.getState().cleared[slot];
  if (!table || !(await sent(slot, table))) return false;
  useSaves.setState((s) => {
    const { [slot]: _back, ...cleared } = s.cleared;
    return { cleared };
  });
  tell({ kind: "back", slot });
  return true;
}
