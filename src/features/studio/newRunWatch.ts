/**
 * Watches for a script saved while the game stands back in a kept run (a new run from there),
 * for the game tested since, and for another game: what kept.ts holds of a new run.
 */
import { useGameTest } from "./gameTest";
import { forgetNewRun, savedAt, tested, useKept } from "./kept";
import { useStudio } from "./store";

export function installNewRun(): () => void {
  // A change to the files takes the test's answer away: what it last said is kept for the save.
  let passed = useGameTest.getState().result?.passed === true;
  const studio = useStudio.subscribe((s, was) => {
    if (s.project !== was.project || (s.phase !== "ready" && was.phase === "ready")) {
      forgetNewRun();
      return;
    }
    if (s.reloads.length > was.reloads.length) {
      const last = s.reloads.at(-1);
      const kept = useKept.getState();
      if (last?.ok) savedAt(s.step, last.script, kept.step === s.step ? kept.to : null, passed);
    }
  });
  const test = useGameTest.subscribe((s, was) => {
    if (s.result && s.result !== was.result) {
      passed = s.result.passed;
      tested();
    }
  });
  return () => {
    studio();
    test();
  };
}
