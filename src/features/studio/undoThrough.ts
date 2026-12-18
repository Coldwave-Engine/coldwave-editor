/**
 * ⌘Z and ⌘⇧Z (Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y) in a code editor that has nothing of its own to
 * undo or redo go to the game's undo and redo. A file just made by New script… opens in Code with
 * the keyboard in it, and the name card promised "⌘Z takes it back": the editor's own undo, empty,
 * would swallow the key. So would a Keep or a Not this one pressed in the text of a file whose
 * change it decided (the file loaded again from disk is no step of the text, `textHistory.ts`).
 * Once the person has typed in it, the keys are the text's again, and the bar's Undo takes the
 * add back.
 */
import { redoDepth, undoDepth } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { executeAction } from "@/platform/actions";
import { getContext, setContext } from "@/platform/context";
import { isMacHost } from "@/platform/keymap";
import { TYPING_CONTEXT } from "./actions";
import { useStudio } from "./store";
import { useTrial } from "./trial";

/** Whether the key is plain undo: ⌘Z on macOS, Ctrl+Z elsewhere, with no other modifier. */
export function isUndoKey(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">, mac: boolean) {
  if (e.key.toLowerCase() !== "z" || e.shiftKey || e.altKey) return false;
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

/** Whether the key is plain redo: ⇧⌘Z on macOS, Ctrl+Shift+Z or Ctrl+Y elsewhere. */
export function isRedoKey(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">, mac: boolean) {
  const key = e.key.toLowerCase();
  if (e.altKey) return false;
  if (mac) return key === "z" && e.shiftKey && e.metaKey && !e.ctrlKey;
  return e.ctrlKey && !e.metaKey && ((key === "z" && e.shiftKey) || (key === "y" && !e.shiftKey));
}

export function installUndoThrough(): () => void {
  const key = (e: KeyboardEvent) => {
    const mac = isMacHost();
    const way = isUndoKey(e, mac) ? "undo" : isRedoKey(e, mac) ? "redo" : null;
    if (!way) return;
    const trial = useTrial.getState();
    if (useStudio.getState().phase !== "ready" || (way === "undo" ? trial.undo : trial.redo) === 0) return;
    const focused = document.activeElement;
    if (!focused?.closest("input, textarea, [contenteditable]")) {
      // Anywhere but in text being typed the game's own binding has it already, unless the
      // button the keyboard was on went from the page with no word of it (a change's Not this
      // one in the text): the window still thinks it is typing, and the binding stood aside.
      if (!getContext()[TYPING_CONTEXT]) return;
      setContext(TYPING_CONTEXT, false);
      if (e.defaultPrevented) return;
      e.preventDefault();
      void executeAction(`studio.step.${way}`);
      return;
    }
    // The keyboard may be on a button in the text (a change's Keep), not on the text itself.
    const editor = focused.closest(".cm-editor");
    const view = editor instanceof HTMLElement ? EditorView.findFromDOM(editor) : null;
    // Untouched: nothing to undo and nothing undone (typing undone to the start is still typing).
    if (!view || undoDepth(view.state) > 0 || redoDepth(view.state) > 0) return;
    // Taken here, the key goes nowhere else: not to the text, nor to the game's own binding
    // (which the action, moving the focus as it runs, could otherwise run a second time).
    e.preventDefault();
    e.stopImmediatePropagation();
    void executeAction(`studio.step.${way}`);
  };
  window.addEventListener("keydown", key, true);
  return () => window.removeEventListener("keydown", key, true);
}
