/**
 * ⌘K, the bar's find. In an open game it opens and shuts Find anything under the bar's field.
 * On the start screen, where no folder is open, it opens the start screen's own find, the one
 * its bar's field opens (`LandingBar.tsx` in the start feature), so the ⌘K the field shows works.
 */
import { executeAction } from "@/platform/actions";
import type { StudioAction } from "./actions";
import { toggleFind } from "./findStore";
import { PROJECT_CONTEXT } from "./model";

/** The start screen's find: what its bar's field runs. */
export const START_FIND = "start.find";
/** Where ⌘K finds: in an open game, or on the start screen, before any folder is open. */
export const FIND_CONTEXT = `${PROJECT_CONTEXT} || !projectOpen`;

export function findAction(): StudioAction {
  return {
    id: "studio.find.open",
    // ⌘K is the bar's find, ahead of what else a keymap gives it.
    keyWhen: FIND_CONTEXT,
    title: "Find anything",
    sentence: "Find anything",
    description:
      "Opens Find anything under the bar's field, and shuts it again: the things of the scene, the lines of the game's scripts and scenes, its assets, the editor's actions and its settings, the one in front shown beside them. On the start screen, opens its find of games, templates and actions.",
    category: "Game",
    when: FIND_CONTEXT,
    run: async ({ ctx }) => {
      if (ctx[PROJECT_CONTEXT]) await toggleFind();
      else await executeAction(START_FIND);
    },
  };
}
