/**
 * When the editor saw a count of the engine's move: a copy's last change, a hand's. The engine
 * numbers each change but keeps no time of it here; the editor stamps the moment it first sees a
 * new number, and says nothing of one it found already there when it began to look.
 */
const seen = new Map<string, { n: number; at: number | null }>();

/** When `key`'s count `n` was first seen to change, in ms since the epoch; null when not seen. */
export function seenChange(key: string, n: number | null | undefined, now = Date.now()): number | null {
  if (n === null || n === undefined) return null;
  const was = seen.get(key);
  if (!was) {
    seen.set(key, { n, at: null });
    return null;
  }
  if (was.n !== n) seen.set(key, { n, at: now });
  return seen.get(key)!.at;
}

/** "4 s ago", "12 min ago"; null past an hour, or with nothing seen. */
export function agoWords(at: number | null, now: number, tx: (s: TemplateStringsArray, ...v: unknown[]) => string) {
  if (at === null) return null;
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return tx`changed ${s} s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? tx`changed ${m} min ago` : null;
}

/** Forgets every count: a new game. */
export function forgetSeen() {
  seen.clear();
}
