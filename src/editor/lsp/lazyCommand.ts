import { activeEditor, editorExtensionsReady } from "@/editor/api";
import type { EditorView } from "@codemirror/view";
import { useRemote } from "@/platform/remote";
import { useProject } from "@/platform/project";

/** Keep a first-use command bound to the document and project that invoked it. */
export function lazyEditorCommand<A extends unknown[], R = unknown>(
  load: () => Promise<(view: EditorView, ...args: A) => R | Promise<R>>,
): (view: EditorView, ...args: A) => Promise<R | undefined> {
  return async (view, ...args) => {
    if (useProject.getState().opening) return;
    const remote = useRemote.getState().session;
    const state = view.state;
    const connected = view.dom.isConnected;
    const active = activeEditor()?.view === view;
    const project = useProject.getState().project;
    const [run, ready] = await Promise.all([load(), editorExtensionsReady(view)]);
    if (
      !ready ||
      useProject.getState().opening ||
      useRemote.getState().session !== remote ||
      (connected && !view.dom.isConnected) ||
      view.state.doc !== state.doc ||
      !view.state.selection.eq(state.selection) ||
      (active && activeEditor()?.view !== view) ||
      useProject.getState().project !== project
    )
      return;
    return await run(view, ...args);
  };
}
