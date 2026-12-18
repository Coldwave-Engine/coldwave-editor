/**
 * What just happened, which the dock says for its first seconds ahead of any standing note
 * (the pace's among them), then gives way. One list for every such line, so the dock's own
 * file only shows what this returns.
 */
import type { ReactNode } from "react";
import { create } from "zustand";
import { useLoop } from "./loop";
import { KeysLine } from "./NewRun";
import { useRecordDone } from "./RecordRun";
import { useRunPlayed } from "./ViewerRun";
import { usePartingSaying } from "./PartingLine";

export interface Saying {
  what: ReactNode;
  /** Which saying it is: a new one is said again for its seconds. */
  kind: string;
  /** The counts stay beside it, as the frames that draw it have them (a watched lane, the interface's line, a new run). */
  counts?: boolean;
}

/** How long a thing that happened is kept to be said; the dock's own seconds say it. */
export const HAPPENED_MS = 4000;

const useHappened = create<{ said: Saying | null }>(() => ({ said: null }));
let forget: ReturnType<typeof setTimeout> | undefined;

/**
 * Something that just happened, said first in the dock for its seconds. A new `key` is said afresh.
 * With `counts` the counts stay beside it (cut first, as its frame draws it); else they give way.
 */
export function happened({ key, what, counts }: { key: string; what: ReactNode; counts?: boolean }): void {
  clearTimeout(forget);
  useHappened.setState({ said: { what, kind: `happened:${key}`, counts } });
  forget = setTimeout(() => useHappened.setState({ said: null }), HAPPENED_MS);
}

/** What `happened` said with `key` is no longer said, if it still is; anything said since stays. */
export function unsay(key: string): void {
  if (useHappened.getState().said?.kind !== `happened:${key}`) return;
  clearTimeout(forget);
  useHappened.setState({ said: null });
}

/** Another game is opened: what just happened in the last one is not said over it. */
export function forgetHappened(): void {
  clearTimeout(forget);
  useHappened.setState({ said: null });
}

/** Something that just happened; else a saved run playing or played to its end; else a recorded run saved or thrown away; else a key that made a new run from its step; else, while a change is compared, where the two runs part. */
export function useSaying(): Saying | null {
  const now = useHappened((s) => s.said);
  const done = useRecordDone();
  const played = useRunPlayed();
  const keys = useLoop((s) => s.keysFrom);
  const parting = usePartingSaying();
  return (
    now ??
    played ??
    done ??
    (keys !== null ? { what: <KeysLine from={keys} />, kind: `keys:${keys}`, counts: true } : null) ??
    parting
  );
}

const useNow = create<{ now: boolean }>(() => ({ now: false }));

/** The dock line is saying what just happened, now: what stands at its right gives way so it is never cut. */
export function useSayingNow(): boolean {
  return useNow((s) => s.now);
}

/** The dock line says, or no longer says, what just happened. */
export function sayingNow(now: boolean): void {
  if (useNow.getState().now !== now) useNow.setState({ now });
}
