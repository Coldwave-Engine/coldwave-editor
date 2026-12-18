/**
 * The asset viewer's actions (viewer.ts): a file of the game opened in it, from a list the
 * arrows go through; shut; the next and the one before; and a file the editor does not show
 * revealed in the system's file manager. Each control of the viewer runs one of these.
 */
import type { StudioAction } from "./actions";
import { revealInFileManager } from "@/platform/fileManager";
import { PROJECT_CONTEXT, projectPath } from "./model";
import { useStudio } from "./store";
import { closeViewer, openViewer, stepViewer, useViewer, viewKindOf } from "./viewer";

const record = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;

export function viewerActions(): StudioAction[] {
  return [
    {
      id: "studio.viewer.open",
      title: "Show a file of the game in the viewer",
      description:
        "Shows a picture, an atlas, a sound, a font, a model or another file that is not text in the middle pane, in place of the game, which stays as it was: a sound's wave to play, a picture's clips playing, its pixels to zoom. Looking writes nothing. Argument: { path } in the game's folder, with { list } (the paths the arrows go through) and { quick: true } for a look Space shuts.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const a = record(arg);
        const path = typeof arg === "string" ? arg : a?.path;
        if (typeof path !== "string" || !viewKindOf(path)) return;
        const list = Array.isArray(a?.list) ? a.list.filter((p): p is string => typeof p === "string") : undefined;
        openViewer(path, { list, quick: a?.quick === true });
      },
    },
    {
      id: "studio.viewer.close",
      title: "Close the file in the viewer",
      sentence: "Close the file in the viewer",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => closeViewer(),
    },
    {
      id: "studio.viewer.next",
      title: "Show the next file in the viewer",
      sentence: "Show the next file in the viewer",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => stepViewer(1),
    },
    {
      id: "studio.viewer.previous",
      title: "Show the file before in the viewer",
      sentence: "Show the file before in the viewer",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => stepViewer(-1),
    },
    {
      id: "studio.viewer.reveal",
      title: "Reveal a file of the game in the file manager",
      description:
        "Shows the file in the system's file manager. Argument: { path } in the game's folder; without one, the viewer's file.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const project = useStudio.getState().project;
        const given = record(arg)?.path;
        const path = typeof given === "string" ? given : useViewer.getState().path;
        const full = project && path ? projectPath(project, path) : null;
        if (full) await revealInFileManager(full);
      },
    },
  ];
}
