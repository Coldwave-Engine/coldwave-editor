/**
 * A failing test named from its recording (T3), for a game with nothing accepted and no git:
 * when the engine's test can place the difference only in a stretch, the editor asks
 * `game.diff`, which plays the game's files on the recorded input aside and compares them with
 * the evidence `frost new` and `frost test --write` keep (.frost/recorded): the first step that
 * differs, the thing, part and field, the value the recording has and the value now, and the
 * script line that wrote it now. The answer is the test's own then, as an engine that found the
 * step itself says it (`against: "recording"`), so the card, the Problems row and both runs on
 * the timeline read it as they read any step. An engine without `game.diff` (E0412) or with no
 * evidence for the run leaves the stretch as it was.
 */
import type { EngineTest } from "@/bindings";
import { call, commands } from "@/platform/ipc";
import { tx } from "@/platform/i18n";

/** `game.diff`'s `differs`, as the engine answers it (testbase 8804d226). */
export interface RecordedDiff {
  step: number;
  entity: string | null;
  component: string | null;
  field: string | null;
  recorded: unknown;
  now: unknown;
  /** The script that writes the value now, from the game's folder, and its line from 1. */
  file: string | null;
  line: number | null;
  /** The engine's sentence of it, when it names no single value. */
  what: string | null;
  /** How many more values differ at that step. */
  more: number;
}

/** A value as the engine's test words write one: a number with its tenths, anything else as JSON. */
export function valueText(value: unknown): string {
  if (typeof value === "number")
    return Number.isInteger(value) ? value.toFixed(1) : String(Math.round(value * 10) / 10);
  return value === null || value === undefined ? "absent" : JSON.stringify(value);
}

/**
 * The test's answer with the recording's difference in it: the step, the value in the words a
 * test says it ("player.Transform.x is 316.7 and was 317.4"), the line that wrote it as the
 * Problems row, what it was told against. Null when the engine named no step or no field.
 */
export function withRecording(result: EngineTest, diff: RecordedDiff | null): EngineTest | null {
  if (!diff || typeof diff.step !== "number") return null;
  const { entity, component, field, step, more } = diff;
  if (!entity || !component || !field) return null;
  const line = `${entity}.${component}.${field} is ${valueText(diff.now)} and was ${valueText(diff.recorded)}`;
  const others = more > 0 ? ` (${more} more value${more === 1 ? "" : "s"} differ)` : "";
  const where = diff.file && diff.line ? `; last written by ${diff.file}:${diff.line}` : "";
  return {
    ...result,
    step,
    line,
    said: `at step ${step}: ${line}${others}${where}. That is the first step that differs from the recording.`,
    problem: {
      file: diff.file,
      line: diff.line ? diff.line - 1 : null,
      message: tx`The test fails at step ${step}: ${line}`,
      code: null,
      error: true,
      entity,
    },
    against: "recording",
    // The engine does not measure how far it differs.
    until: undefined,
    stretch: null,
    reason: null,
  };
}

/** Asks the engine where the run first differs from its recording; null when it cannot say. */
export async function recordedDiff(): Promise<RecordedDiff | null> {
  try {
    const said = JSON.parse(await call(commands.engineRead("game.diff", "{}"))) as { differs: RecordedDiff | null };
    return said.differs ?? null;
  } catch {
    // An engine before game.diff (E0412), or a game it cannot play aside: the stretch stands.
    return null;
  }
}
