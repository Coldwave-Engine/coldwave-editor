/**
 * A game in a folder that cannot be written (a copy made read-only, a disk that is). It opens
 * and plays like any game. The host refuses each write in words that begin "Not written:";
 * whoever asked for the write hands the refusal here, and it is said where the window says
 * what just happened (the dock, unwritableDock.ts). This file knows no screen, so the modules
 * that write (values, the trial) can use it.
 */
import { createElement, type ReactNode } from "react";
import { create } from "zustand";
import { tx } from "@/platform/i18n";
import { errorText } from "./model";

/** How the host begins every refusal of a write. */
const NOT_WRITTEN = "Not written:";

/**
 * Whether the open game's folder cannot be written, for any screen that wants to say so
 * itself; and, by `Part.field`, how many times a value set by hand was put back to what the
 * file holds because its write was refused: a field showing it takes the file's value then,
 * even while it has the keyboard.
 */
export const useUnwritable = create<{ locked: boolean; back: Record<string, number> }>(() => ({
  locked: false,
  back: {},
}));

/** A value of `component`.`field` set by hand is what the file holds again: its write was refused. */
export function wentBack(component: string, field: string): void {
  const key = `${component}.${field}`;
  useUnwritable.setState((s) => ({ back: { ...s.back, [key]: (s.back[key] ?? 0) + 1 } }));
}

/** The host's words when `refusal` is a write it refused because the folder cannot be written; else null. */
export function notWritten(refusal: unknown): string | null {
  const words = errorText(refusal);
  return words.startsWith(NOT_WRITTEN) ? words : null;
}

let said = 0;
let say: ((saying: { key: string; what: ReactNode }) => void) | null = null;

/** Where a refused write is said (the dock's line); null takes it away. */
export function sayRefusalsWith(how: typeof say): void {
  say = how;
}

/**
 * Says a refused write in the dock, with the host's own words as its title. True when
 * `refusal` was one: the caller then puts what it showed back to what the file holds.
 */
export function sayNotWritten(refusal: unknown): boolean {
  const words = notWritten(refusal);
  if (words === null) return false;
  useUnwritable.setState({ locked: true });
  say?.({
    key: `notWritten:${++said}`,
    what: createElement("span", { role: "status", title: words }, tx("Not written: the folder cannot be written")),
  });
  return true;
}

/**
 * Says in the dock, short, a step the host moved without changing anything, with the host's
 * own words as its title: a rename the engine would not take back or make again.
 */
export function sayUnmoved(short: string, words: string): void {
  say?.({ key: `unmoved:${++said}`, what: createElement("span", { role: "status", title: words }, short) });
}
