/**
 * Choosing another engine in Settings moves the running game to it at once: never a game
 * that goes on running on the engine it was started with while Settings names another.
 */
import { currentEngineSettings } from "@/platform/engineSettings";
import { useProject } from "@/platform/project";
import { switchEngine } from "./store";

/** Watches the engine Settings names, and moves the game when it changes. */
export function installEngineSwitch(): () => void {
  let named = currentEngineSettings().frostPath;
  let root = useProject.getState().project?.root ?? null;
  return useProject.subscribe((s) => {
    const now = currentEngineSettings().frostPath;
    const here = s.project?.root ?? null;
    // Another project starts on whatever is named; only a change for the same game moves it.
    if (here !== root) {
      root = here;
      named = now;
      return;
    }
    if (now === named) return;
    named = now;
    // A game the other engine replays differently starts again there; the dock line says so.
    void switchEngine();
  });
}
