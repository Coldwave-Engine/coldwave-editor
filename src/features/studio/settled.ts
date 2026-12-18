/**
 * A value read from a store that keeps its identity while it is the same: a box worked out
 * again from a read that moved nothing, a list of outlines made anew, a number from a part.
 * What reads it draws again only when it changed, never because the store answered again.
 */
import { useRef, useState } from "react";
import type { StateCreator } from "zustand";

/** A record of plain data: made by `{}` (or with no prototype), not by a class. */
const plain = (o: object) => [Object.prototype, null].includes(Object.getPrototypeOf(o) as object | null);

/**
 * Plain data equal by content: numbers, strings, booleans, null, arrays and plain records of
 * them; a Map by its keys and the data under them, a Set by its members. Any other object (a
 * date, a class's) is the same only as itself: its keys do not say what it holds.
 */
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (a instanceof Map || b instanceof Map)
    return (
      a instanceof Map &&
      b instanceof Map &&
      a.size === b.size &&
      [...a].every(([key, value]) => b.has(key) && sameData(value, b.get(key)))
    );
  if (a instanceof Set || b instanceof Set)
    return a instanceof Set && b instanceof Set && a.size === b.size && [...a].every((member) => b.has(member));
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (!Array.isArray(a) && !(plain(a) && plain(b))) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => sameData((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/**
 * A selector for a store whose answer is kept while it is the same data, as `useShallow` keeps
 * one equal at its top: `useStudio(useSameData((s) => ...))`.
 */
export function useSameData<S, T>(select: (state: S) => T): (state: S) => T {
  const last = useRef<{ value: T } | null>(null);
  return (state) => {
    const value = select(state);
    if (last.current && sameData(last.current.value, value)) return last.current.value;
    last.current = { value };
    return value;
  };
}

/** What came, unless it is the same data as what is held: then what is held, so its readers keep it. */
export function kept<T>(held: T, came: T): T {
  return sameData(held, came) ? held : came;
}

/**
 * A value worked out in a render, kept while it is the same data: a part handed it draws again
 * only when it changed, not each time the one handing it draws.
 */
export function useSame<T>(value: T): T {
  // Kept as state, set while drawing when it changed, as React keeps what an earlier render saw.
  const [held, hold] = useState(value);
  if (sameData(held, value)) return held;
  hold(value);
  return value;
}

/**
 * A store whose every write keeps what it holds where the write brings the same data, and
 * tells no reader when nothing changed: `create(keepsSame<S>(() => initial))`. For the stores
 * a file's change asks again whose readers only draw (the trial's files, the tuning): a read
 * whose answer is as before draws nothing again. Not for a store whose list is read by its
 * identity as "answered again" (the trial's changes, the test's result, the check), and not for
 * a store that holds pictures: each write compares.
 */
export function keepsSame<S extends object>(init: StateCreator<S, [], []>): StateCreator<S, [], []> {
  return (set, get, api) => {
    const write = ((partial: S | Partial<S> | ((state: S) => S | Partial<S>), replace?: boolean) => {
      const held = get();
      const came = typeof partial === "function" ? partial(held) : partial;
      if (replace) return set(came as S, true);
      const next: Partial<S> = {};
      let changed = false;
      for (const key of Object.keys(came) as (keyof S)[]) {
        next[key] = kept(held[key], (came as S)[key]);
        changed ||= !Object.is(next[key], held[key]);
      }
      // The state held, unchanged: the store tells no one.
      set(changed ? next : held);
    }) as typeof set;
    api.setState = write;
    return init(write, get, api);
  };
}
