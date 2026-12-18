/**
 * How many problems the game has, one count for every place that says it (the dock under the
 * game, the Code layout's foot): the check's errors and a failing test of the game's own
 * recorded run, which is a row of the Problems window too; and the check's warnings.
 */
import { useGameTest } from "./gameTest";
import type { EngineProblem } from "@/platform/ipc";
import { useStudio } from "./store";

export function countProblems(check: Pick<EngineProblem, "error">[], testFails: boolean) {
  const warnings = check.filter((p) => !p.error).length;
  return { errors: check.length - warnings + (testFails ? 1 : 0), warnings };
}

/** Read as numbers: the check answers anew after every save, and the counts change far less often. */
export function useProblemCount(): { errors: number; warnings: number } {
  const errors = useStudio((s) => s.check.filter((p) => p.error).length);
  const all = useStudio((s) => s.check.length);
  const testFails = useGameTest((s) => s.result?.passed === false);
  return { errors: errors + (testFails ? 1 : 0), warnings: all - errors };
}
