/**
 * Offers a new conversation its own copy of the game where the engine makes copies: asked as
 * the studio starts and whenever the engine in use or the game's phase changes (`copy.list`
 * answers; an engine from before copies refuses it), with the choice the game was last left
 * with (agents/ownCopy.ts). Gone with the game, the offer and the choice are let go here; the
 * game's remembered choice stays.
 */
import { chooseOwnCopy, rememberedFor, useOwnCopy } from "@/features/agents/ownCopy";
import { useProject } from "@/platform/project";
import { call, commands } from "@/platform/ipc";
import { useStudio } from "./store";

/** No copy is offered: the host is told too, so no conversation is started in one (the game's remembered choice stays). */
function letGo() {
  if (useOwnCopy.getState().chosen) void call(commands.engineAgentInCopy(false)).catch(() => {});
  useOwnCopy.setState({ offered: false, chosen: false });
}

/** Keeps whether the engine makes copies; returns the stop. Started with the studio. */
export function watchOwnCopy(): () => void {
  let asked = 0;
  const ask = () => {
    const mine = ++asked;
    void call(commands.engineCopies())
      .then(() => {
        if (mine !== asked) return;
        useOwnCopy.setState({ offered: true });
        // The game was left with its new conversations in their own copy: so they start again.
        if (rememberedFor(useProject.getState().project?.root ?? null) && !useOwnCopy.getState().chosen)
          void chooseOwnCopy(true);
      })
      .catch(() => mine === asked && letGo());
  };
  ask();
  const off = useStudio.subscribe((s, prev) => {
    if (s.engine?.frost !== prev.engine?.frost || s.phase !== prev.phase) ask();
  });
  return () => {
    asked += 1;
    off();
    letGo();
  };
}
