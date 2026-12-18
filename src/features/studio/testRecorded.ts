/**
 * Which of the game's tested files had a recording to play. A project file with no `replay`
 * played nothing: the engine says so of the run (its state `no_replay`, which the door reads as
 * `noReplay`), and one from before counts it as passed and says "nothing to replay" of it. That
 * tested nothing, so the editor counts it as neither passed nor failed and says it has no
 * recorded run.
 */
import type { EngineTest } from "@/bindings";

/** The engine's words for a project file with no recording, at the start of its line. */
const NOTHING_TO_REPLAY = "nothing to replay";

/** A run, or the test's own line, that played nothing: the file has no recording. */
export function unrecorded(run: { passed: boolean; line: string; noReplay?: boolean | number }): boolean {
  // The test's own `noReplay` is a count of its runs; a run's is whether it is one of them.
  if (run.noReplay === true) return true;
  return run.passed && run.line.startsWith(NOTHING_TO_REPLAY);
}

/** The runs that played a recording, and how many of those pass. */
export function recordedCount(result: EngineTest): { played: number; passing: number } {
  const each = result.each ?? [];
  const counted = each.length > 0 ? each.filter(unrecorded).length : unrecorded(result) ? result.runs : 0;
  const none = Math.min(result.runs, Math.max(counted, result.noReplay ?? 0));
  return { played: result.runs - none, passing: result.runs - result.failed - none };
}

/** The game's own run (the project file it opens with) has no recording. */
export function ownUnrecorded(result: EngineTest, own: string | null): boolean {
  const run = (result.each ?? []).find((r) => r.run === (result.own ? result.run : own));
  if (run) return unrecorded(run);
  return result.own ? unrecorded(result) : false;
}
