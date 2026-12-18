/**
 * Code opens on the game's script (code frame 1 and the window's Code state: the script in front,
 * the game beside it), never on an empty editor with the workbench's hints. On going to Code with
 * no file of the game open, the game's first script is opened in front, the keyboard left where it
 * was. A file the person had open stays the one in front, and so does one they asked for since
 * Code was shown, however long it takes to come: the script gives way to an ask, not to a clock.
 */
import { editorController, isTextInput, useEditorStatus, useTabs } from "@/editor/core/controller";
import { editorService } from "@/workbench/contributions";
import { useStudioLayout } from "./layout";
import { projectFolder } from "./model";
import { useStudio } from "./store";

/** The game's script Code opens on: the first the project file lists; null with none. */
export function scriptToOpen(project: string | null, scripts: readonly string[] | undefined): string | null {
  const first = scripts?.find((s) => /\.luau$/.test(s));
  return project && first ? `${projectFolder(project)}/${first}` : null;
}

/**
 * Whether Code opens the script by itself: only in Code, with a game that runs, no file open
 * (`files`: the tabs that are files, in front or not, come or coming), and no file asked for
 * since Code was shown (`asked` then and now: the editor's count of opens asked of it, landed
 * or not). An ask still on its way has no tab yet, and the script opened after it would be the
 * later ask, which the editor puts in front.
 */
export function opensScript(s: {
  layout: string | null;
  phase: string;
  front: string | null;
  files: number;
  askedThen: number;
  askedNow: number;
}): boolean {
  return s.layout === "code" && s.phase === "ready" && !s.front && s.files === 0 && s.askedNow === s.askedThen;
}

/** The files open as tabs, in any pane, in front or behind. */
const fileTabs = (): string[] =>
  Object.values(useTabs.getState().panes).flatMap((pane) =>
    pane.tabs.flatMap((tab) => (isTextInput(tab.input) ? [tab.input.path] : [])),
  );

async function openIfEmpty(askedThen: number) {
  const { project, info, phase } = useStudio.getState();
  const before = fileTabs();
  const go = opensScript({
    layout: useStudioLayout.getState().layout,
    phase,
    front: useEditorStatus.getState().status?.path ?? null,
    files: before.length,
    askedThen,
    askedNow: editorController().openAsks(),
  });
  const path = go ? scriptToOpen(project, info?.scripts) : null;
  if (!path) return;
  await editorService()
    .openFile(path, { focus: false })
    .catch(() => {});
  // The second line: a file asked for before Code was shown can land while the script is on
  // its way, and the editor puts the later ask (the script) in front. Theirs goes back in front.
  const theirs = fileTabs().find((file) => file !== path && !before.includes(file));
  if (theirs && useEditorStatus.getState().status?.path !== theirs)
    await editorService()
      .openFile(theirs, { focus: false })
      .catch(() => {});
}

/** How long a way into Code that opens a file of its own (a place a card names) has to ask for it first. */
const OPEN_AFTER_MS = 300;

export function installCodeOpens(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  // What the editor had been asked to open when Code was shown: kept while a wait is on.
  let asked = 0;
  const soon = () => {
    if (timer !== null) clearTimeout(timer);
    else asked = editorController().openAsks();
    timer = setTimeout(() => {
      timer = null;
      void openIfEmpty(asked);
    }, OPEN_AFTER_MS);
  };
  const offLayout = useStudioLayout.subscribe((s, was) => {
    if (s.layout === "code" && was.layout !== "code") soon();
  });
  // A game opened in Code is found after the layout was set: its first answer opens the script.
  const offGame = useStudio.subscribe((s, was) => {
    if (s.phase === "ready" && was.phase !== "ready") soon();
  });
  return () => {
    offLayout();
    offGame();
    if (timer !== null) clearTimeout(timer);
  };
}
