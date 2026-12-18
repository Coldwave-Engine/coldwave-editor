/**
 * Keeps what the agents' modes say of themselves true for the engine in use: an engine that
 * gives each hand a token of its own holds a planning conversation to reads on every
 * connection, so Plans only "changes nothing"; one from before cannot, and the mode says only
 * that the game refuses its changes. The engine's status says which (`handsShareAFile`), asked
 * as the studio starts and whenever the engine in use or the game's phase changes.
 */
import { useSharedHands } from "@/features/agents/sharedHands";
import { currentEngineSettings } from "@/platform/engineSettings";
import { call, commands } from "@/platform/ipc";
import { useStudio } from "./store";

/** Asks the engine's status and keeps what it says; returns the stop. Started with the studio. */
export function watchSharedHands(): () => void {
  let asked = 0;
  const ask = () => {
    const mine = ++asked;
    void call(commands.engineStatus(currentEngineSettings().frostPath || null))
      .then((status) => {
        if (mine === asked) useSharedHands.setState({ shared: status.handsShareAFile === true });
      })
      .catch(() => {});
  };
  ask();
  const off = useStudio.subscribe((s, prev) => {
    if (s.engine?.frost !== prev.engine?.frost || s.phase !== prev.phase) ask();
  });
  return () => {
    asked += 1;
    off();
  };
}
