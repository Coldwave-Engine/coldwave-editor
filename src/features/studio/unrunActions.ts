/** The action of a game opened only to read: the other answer, given from the transport. */
import { useProject } from "@/platform/project";
import type { StudioAction } from "./actions";
import { PROJECT_CONTEXT } from "./model";
import { playWhenOpened } from "./playOpened";
import { startGame, useStudio } from "./store";
import { openAndRun } from "./unrun";

export function unrunActions(detect: () => void | Promise<void>): StudioAction[] {
  return [
    {
      id: "studio.game.openAndRun",
      title: "Open the game and let it run",
      sentence: "Open the game and let it run",
      description:
        "For a game opened with only its files read: lets its folder run from now on (it is not asked again) and starts and plays the game. Does nothing in a game that may already run.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async () => {
        const root = useProject.getState().project?.root;
        if (!root || !(await openAndRun())) return;
        // Run is asked for, not only open: the game is looked at again, starts, and plays once it runs.
        playWhenOpened(root);
        await detect();
        const { phase, problem } = useStudio.getState();
        if (phase === "stopped" && problem === null) await startGame();
      },
    },
  ];
}
