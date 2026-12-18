/**
 * The names files of the game had before the person renamed them in this window, by their
 * names now: the rail says the script the engine loads under its new name was renamed, not
 * changed. A rename taken back forgets it; made again, it is known again.
 */
const before = new Map<string, string>();

export function noteRenamed(from: string, to: string): void {
  before.delete(from);
  before.set(to, from);
}

export function forgetRenamed(to: string): void {
  before.delete(to);
}

/** The name `file` had before it was renamed here; null for one not renamed. */
export function renamedFrom(file: string): string | null {
  return before.get(file) ?? null;
}
