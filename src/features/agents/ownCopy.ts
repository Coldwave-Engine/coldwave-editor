/**
 * Whether a new conversation starts in its own copy of the game: offered where the game's
 * engine makes copies (the studio keeps `offered`, studio/ownCopy.ts), chosen in the composer's
 * mode list, and told to the host, which makes the next conversation of the window in a copy of
 * its own (ide-host ops/engine/own_copy.rs). Off until the person chooses it.
 *
 * The choice is remembered per game, by the game's folder, in this computer's local storage
 * under `coldwave.conversation.ownCopy` (beside the mode list's own `…neverAsks`): the game
 * opened again offers it chosen, in any window.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { useProject } from "@/platform/project";

export const useOwnCopy = create<{ offered: boolean; chosen: boolean }>(() => ({ offered: false, chosen: false }));

const KEY = "coldwave.conversation.ownCopy";

/** The games, by folder, whose new conversations start in their own copy. */
function remembered(): Record<string, true> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, true>;
  } catch {
    return {};
  }
}

/** Whether the game in `root` was last left with its new conversations in their own copy. */
export function rememberedFor(root: string | null): boolean {
  return !!root && !!remembered()[root];
}

/** The person chose where the next conversation works: in its own copy, or in the game. */
export async function chooseOwnCopy(on: boolean): Promise<void> {
  useOwnCopy.setState({ chosen: on });
  const root = useProject.getState().project?.root ?? null;
  if (root) {
    try {
      const { [root]: _, ...rest } = remembered();
      localStorage.setItem(KEY, JSON.stringify(on ? { ...rest, [root]: true } : rest));
    } catch {
      // Not remembered: the next time the game opens it starts in the game.
    }
  }
  try {
    await call(commands.engineAgentInCopy(on));
  } catch {
    useOwnCopy.setState({ chosen: false });
  }
}
