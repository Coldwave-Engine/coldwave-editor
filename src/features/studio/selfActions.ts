/**
 * "The editor's own speed": opened from the dock line's Why? panel or the command search, its
 * count started again, or copied as a text report to paste into an issue.
 */
import type { StudioAction } from "./actions";
import { useDock } from "./dock";
import { setStudioLayout } from "./layout";
import { PROJECT_CONTEXT } from "./model";
import { usePlatform } from "@/platform/platformInfo";
import { readCount, reportOf, seenNow, theCount } from "./selfCount";
import { resetSelfProfile } from "./selfProfile";

export function selfActions(): StudioAction[] {
  return [
    {
      id: "studio.self.show",
      title: "Show the editor's own speed",
      sentence: "Show the editor's own speed",
      description:
        "Opens over the timeline what the editor itself does a second: how often its page draws again and where, the calls to the editor's backend with their bytes, the game's pictures and their age, the memory of the app, its page and the engine, and the startup's steps.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        setStudioLayout("studio");
        useDock.setState({ panel: "self" });
      },
    },
    {
      id: "studio.self.restart",
      title: "Count the editor's own speed again",
      sentence: "Count the editor's own speed again",
      description: "Forgets what the editor's own speed counted so far and counts again from now.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        resetSelfProfile();
        theCount()?.reset();
      },
    },
    {
      id: "studio.self.copy",
      title: "Copy a report of the editor's own speed",
      sentence: "Copy a report of the editor's own speed",
      description:
        "Copies what the editor's own speed counted as text to paste into an issue: counts, command names, sizes, times and memory, with no file's or game's name.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async () => {
        readCount();
        await navigator.clipboard?.writeText(
          reportOf(seenNow(), usePlatform.getState().version ?? "version not known"),
        );
      },
    },
  ];
}
