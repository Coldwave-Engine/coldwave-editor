/**
 * What the recording has for a value where a failing test says the run differs, for the
 * Inspector to say under that value's row as T3 draws it: "the recording has 331.0 here". It is
 * the run as accepted at the step on the rail (testRuns.ts, `world.series {against}`), or at the
 * first step that differs the value the engine named in its failure. Only for the thing, part
 * and field the engine named, and only over the steps the run differs at.
 */
import { useShallow } from "zustand/react/shallow";
import { useStudio } from "./store";
import { useTestRuns } from "./testRuns";
import { valueAt } from "./TestRunsLane";
import type { Stretch } from "./watch";
import { thingById } from "./thingIndex";

type Differs = NonNullable<ReturnType<typeof useTestRuns.getState>["differs"]>;

/** The recording's value at `step` for the named field of the named thing; null when it says none there. */
export function recordedAt(
  differs: Differs | null,
  accepted: readonly Stretch[],
  at: { thing: string | null; component: string; field: string; step: number },
): string | null {
  if (!differs || at.thing !== differs.thing) return null;
  if (at.component !== differs.component || at.field !== differs.field) return null;
  // Over the steps it differs at: from the first, to the last the engine says (to the end when it says none).
  if (at.step < differs.step || (typeof differs.until === "number" && at.step > differs.until)) return null;
  const read = valueAt(accepted, at.step);
  if (read !== null) return numberWords(read);
  return at.step === differs.step ? differs.was : null;
}

/** A number as a field shows it: one decimal at least, as "331.0". */
function numberWords(value: number): string {
  return Number.isInteger(value) ? value.toFixed(1) : String(+value.toFixed(3));
}

/** For a row of the picked thing: what the recording has for one of its fields here, the first that has one. */
export function useRecordedHere(component: string, fields: readonly string[]): string | null {
  const [thing, step] = useStudio(
    useShallow((s) => [thingById(s.entities, s.selection)?.name ?? null, s.step] as const),
  );
  const differs = useTestRuns((s) => s.differs);
  const accepted = useTestRuns((s) => s.accepted);
  for (const field of fields) {
    const said = recordedAt(differs, accepted, { thing, component, field, step });
    if (said !== null) return said;
  }
  return null;
}
