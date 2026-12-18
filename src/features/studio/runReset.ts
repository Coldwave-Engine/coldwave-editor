/**
 * A game's run is its own: the run kept past the moment, a new run from a save, how the
 * moment was reached and the stretch the lanes show all belong to the game that played them.
 * When the window's game changes (another opened, or none) they are forgotten, so the next
 * game's transport and act strip say only what its own engine answers.
 */
import { useAhead } from "./ahead";
import { useBehind } from "./behindSteps";
import { usePace } from "./gamePace";
import { useInput } from "./input";
import { useNewRun, useKept } from "./kept";
import { useWound } from "./scrub";
import { useSpan } from "./span";
import { useStopWhy } from "./stopNil";
import { useStudio } from "./store";
import { useTestRuns } from "./testRuns";

/** Forgets every run the window's last game had. */
export function forgetRuns() {
  useKept.setState({ step: null, to: null, keyframes: null });
  useNewRun.setState({ run: null });
  useWound.setState({ step: null, wound: null, brought: false });
  useSpan.setState({ kept: null });
  useAhead.setState({ ahead: null });
  useBehind.setState({ behind: null, problem: null });
  usePace.setState({ pace: null });
  useInput.setState({ runs: [] });
  useStopWhy.setState({ asked: null });
  useTestRuns.setState({ differs: null, now: [], accepted: [], events: [], problem: null });
}

/** Forgets them each time the window's game changes. */
export function installRunReset(): () => void {
  return useStudio.subscribe((s, prev) => {
    if (s.project !== prev.project) forgetRuns();
  });
}
