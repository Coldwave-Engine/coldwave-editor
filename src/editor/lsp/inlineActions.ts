import type { EditorView } from "@codemirror/view";
import { activeEditor, focusedCellEditor } from "@/editor/api";
import { registerActions, type Action } from "@/platform/actions";
import { lazyEditorCommand } from "./lazyCommand";
import { CONTEXT_KEY } from "./inlineState";
const triggerInline = lazyEditorCommand(async () => (await import("./inlineCompletion")).triggerInline);
const acceptInline = lazyEditorCommand(async () => (await import("./inlineCompletion")).acceptInline);
const dismissInline = lazyEditorCommand(async () => (await import("./inlineCompletion")).dismissInline);
const cycleInline = lazyEditorCommand(async () => (await import("./inlineCompletion")).cycleInline);

const VISIBLE = `editorTextFocus && ${CONTEXT_KEY}`;

function onView(run: (view: EditorView) => unknown): Action["run"] {
  return () => {
    // A focused notebook cell editor is the editor (the notebook publishes the editor keys).
    const view = focusedCellEditor() ?? activeEditor()?.view;
    if (view) void run(view);
  };
}

export function registerInlineCompletionActions(): () => void {
  const shown = (id: string, title: string, run: (v: EditorView) => unknown): Action => ({
    id,
    title,
    category: "Inline Completion",
    when: VISIBLE,
    run: onView(run),
  });
  return registerActions([
    {
      id: "editor.inlineCompletion.trigger",
      title: "Call Inline Completion",
      category: "Code",
      when: "editorTextFocus",
      keywords: ["ghost text", "inline suggestion"],
      run: onView(triggerInline),
    },
    shown("editor.inlineCompletion.accept", "Insert Inline Proposal", (v) => acceptInline(v)),
    shown("editor.inlineCompletion.acceptWord", "Insert Inline Proposal: Next Word", (v) => acceptInline(v, true)),
    shown("editor.inlineCompletion.dismiss", "Hide Inline Proposal", dismissInline),
    shown("editor.inlineCompletion.next", "Show Next Inline Proposal", (v) => cycleInline(v, 1)),
    shown("editor.inlineCompletion.previous", "Show Previous Inline Proposal", (v) => cycleInline(v, -1)),
  ]);
}
