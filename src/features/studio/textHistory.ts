/**
 * The undo history of a game's text is the person's own. The editor loading a file of the game
 * again from disk (an agent's write, a change on trial put back or kept by the host) changes the
 * text, but it is no step of the text: ⌘Z never takes a file back to what it was before the disk
 * changed, which would then be saved over it. And a file whose last change was an undo or a redo
 * of the text is saved as the person's, but that save decides nothing about a change on trial.
 */
import { EditorState, Transaction, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { registerEditorContribution, remoteChange } from "@/editor/api";
import { projectFolder, relativeTo } from "./model";
import { useStudio } from "./store";

/** Files of the game whose text last changed by an undo or redo of the text. */
const undone = new Set<string>();
const normal = (path: string) => path.replace(/\\/g, "/");

function inGame(path: string): boolean {
  const project = useStudio.getState().project;
  return project !== null && relativeTo(projectFolder(project), path) !== null;
}

/** Whether the text of `path` last changed by an undo or a redo of the text, not by typing. */
export function changedByUndo(path: string): boolean {
  return undone.has(normal(path));
}

function gameText(path: string): Extension {
  const key = normal(path);
  return [
    // A change the backend made (the file loaded again) is put in no history.
    EditorState.transactionFilter.of((tr) => {
      if (!tr.docChanged || !tr.annotation(remoteChange) || tr.annotation(Transaction.addToHistory) === false)
        return tr;
      if (!inGame(path)) return tr;
      return { changes: tr.changes, annotations: [remoteChange.of(true), Transaction.addToHistory.of(false)] };
    }),
    EditorView.updateListener.of((update) => {
      for (const tr of update.transactions) {
        if (!tr.docChanged || tr.annotation(remoteChange)) continue;
        if (tr.isUserEvent("undo") || tr.isUserEvent("redo")) undone.add(key);
        else if (tr.annotation(Transaction.userEvent) !== undefined) undone.delete(key);
      }
    }),
  ];
}

export function installTextHistory(): () => void {
  const off = registerEditorContribution({
    id: "studio.textHistory",
    extensions: (ctx) => (ctx.virtual ? [] : [gameText(ctx.path)]),
  });
  return () => {
    off();
    undone.clear();
  };
}
