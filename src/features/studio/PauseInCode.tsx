/**
 * A stop while the Display is out of view: the code opens at the line, and the card that
 * says where, with what values and how to go on stands at the corner of the script.
 */
import { EditorView, ViewPlugin } from "@codemirror/view";
import { createRoot, type Root } from "react-dom/client";
import { editorService } from "@/workbench/contributions";
import { useStudioLayout } from "./layout";
import { PauseCard } from "./PauseCard";
import { usePause } from "./pause";

function Card() {
  const { pause, display } = usePause();
  return pause && !display ? <PauseCard pause={pause} inCode /> : null;
}

/** The card over a script's editor. */
export const stopInCode = ViewPlugin.fromClass(
  class {
    private readonly host = document.createElement("div");
    private readonly root: Root;
    constructor(view: EditorView) {
      view.dom.appendChild(this.host);
      this.root = createRoot(this.host);
      this.root.render(<Card />);
    }
    destroy() {
      const { root, host } = this;
      // Not while the editor that holds it is itself being drawn.
      queueMicrotask(() => {
        root.unmount();
        host.remove();
      });
    }
  },
);

/**
 * With the Display not there to show a stop, the line of a new one at a breakpoint or after a
 * step is opened in the code: the person asked for it. A script that failed moves no caret:
 * in Code its file is brought to the front with the line in view (pauseLine.ts); elsewhere it
 * is in the status, and opens at a click.
 */
export function installStopInCode(): () => void {
  return usePause.subscribe((s, was) => {
    const top = s.pause?.frames[0];
    const before = was.pause?.frames[0];
    // In Code the text is in view beside the game: it goes to the line there too.
    const shown = s.display && useStudioLayout.getState().layout !== "code";
    if (!top || shown || (before?.file === top.file && before.line === top.line && was.pause)) return;
    // A script that failed is opened beside the game too, its line brought into view, but the
    // caret stays where the person was typing: they did not ask to go there.
    if (s.pause?.error) {
      if (useStudioLayout.getState().layout === "code") void editorService().openFile(top.file, { focus: false });
      return;
    }
    void editorService().openFile(top.file, { focus: true, selection: { line: top.line - 1, col: 0 } });
  });
}
