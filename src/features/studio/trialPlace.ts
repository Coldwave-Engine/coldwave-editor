/**
 * One change of a file on trial decided by itself: "Not this one" and "Keep" on a change's head
 * in the text, for a file that differs in several places. The host decides a place through two
 * commands of its own (engine_trial_discard_change, engine_trial_keep_change: the change as a
 * line diff of the kept text and the text on disk gives it). A host that does not have them yet
 * decides a file as a whole, and the heads say so ("Not this file", "Keep the file"): the
 * buttons are a change's only while `decidesPlaces()`.
 */
import { commands } from "@/bindings";
import type { EngineTrialDecided, IdeError } from "@/bindings";
import { call } from "@/platform/ipc";
import { errorText } from "./model";
import { noteDecided, refreshSteps, refreshTrial, useTrial } from "./trial";

/** Where a change stands, lines from 1: in the text on disk (`at`, `added`), in the kept text (`was`, `removed`). */
export interface TrialPlace {
  at: number;
  added: number;
  was: number;
  removed: number;
}

type Said = { status: "ok"; data: EngineTrialDecided } | { status: "error"; error: IdeError };
type Decides = (path: string, change: TrialPlace) => Promise<Said>;
const door = commands as unknown as Partial<Record<"engineTrialKeepChange" | "engineTrialDiscardChange", Decides>>;

/** Whether this host decides one change of a file by itself. */
export const decidesPlaces = (): boolean =>
  typeof door.engineTrialKeepChange === "function" && typeof door.engineTrialDiscardChange === "function";

/** A place as the action's argument gives it; null when it is not one. */
export function asPlace(arg: unknown): { path: string; place: TrialPlace } | null {
  const said = arg as ({ path?: unknown } & Partial<Record<keyof TrialPlace, unknown>>) | undefined;
  if (!said || typeof said.path !== "string") return null;
  const { at, added, was, removed } = said;
  if (![at, added, was, removed].every((n) => typeof n === "number" && Number.isInteger(n) && n >= 0)) return null;
  return { path: said.path, place: { at, added, was, removed } as TrialPlace };
}

/**
 * Keeps (`kept`) or puts back (`putBack`) the one change at `place` of the file `path`; the
 * file's other changes stay on trial and are read again. One step that Undo takes back. What
 * the host refuses (the file is no longer as it was when the change was read) is said as the
 * trial's problem, with nothing decided.
 */
export async function decidePlace(kind: "kept" | "putBack", path: string, place: TrialPlace): Promise<void> {
  const decide = kind === "kept" ? door.engineTrialKeepChange : door.engineTrialDiscardChange;
  const trial = useTrial.getState();
  if (!decide || trial.busy || !trial.changes.some((c) => c.path === path)) return;
  useTrial.setState({ busy: true, problem: null });
  try {
    const done = await call(decide(path, place));
    if (done.step > 0)
      noteDecided(
        kind,
        done.files.map((f) => f.path),
        true,
      );
  } catch (e) {
    useTrial.setState({ problem: errorText(e) });
  }
  useTrial.setState({ busy: false });
  await refreshTrial();
  await refreshSteps();
}
