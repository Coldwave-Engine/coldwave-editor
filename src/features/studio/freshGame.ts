/**
 * Another game opened starts clean. What belongs to the game that was open is let go in the one
 * place a game is replaced: the store's `detectProject` empties the store (the pick, the scene,
 * the problem) before it looks for the next game, and as it does, the rest goes: the dock's open
 * panel, the tool in hand, a layout that shows a game's content (Animation, Debug), what the
 * dock line was saying, the tests' answer and the test picked, an Accept's card, the script
 * state and the saves read, the value watched, the Why? card. So no sentence, panel or tool of one game is seen over the next, and a game that
 * does not open shows nothing of the one before it.
 */
import { useAccepted } from "./acceptStep";
import { useArrangement } from "./arrangement";
import { useDock } from "./dock";
import { useGameTest } from "./gameTest";
import { useTool } from "./handles";
import { forgetHappened } from "./saying";
import { useSaves } from "./saves";
import { useScriptState } from "./scriptState";
import { useStudio } from "./store";
import { useWatch } from "./watch";
import { resetWhy } from "./why";

/** Lets go of everything that was the last game's. */
export function freshGame(): void {
  useDock.setState({ panel: null });
  // The tool a game opens with (Move), and no change under way.
  useTool.setState({ tool: "move", following: null, busy: false });
  // A layout for a game's content falls back to Game: the next game may have none of it.
  useArrangement.setState({ arrangement: "game" });
  forgetHappened();
  useGameTest.setState({ running: false, result: null, failure: null, picked: null });
  useAccepted.setState({ step: null, run: null, shots: 0 });
  useScriptState.setState({ said: null, before: null, problem: null, older: false, open: {} });
  useSaves.setState({ saves: null, problem: null, older: false, changed: [], cleared: {}, told: null });
  useWatch.setState({ watched: null, engine: "unknown", stretches: [], problem: null, now: undefined });
  resetWhy();
}

/** Has every game opened start clean: as the store lets go of the last one. Returns the way to stop. */
export function installFreshGame(): () => void {
  return useStudio.subscribe((s, was) => {
    if (s.project === null && was.project !== null) freshGame();
  });
}
