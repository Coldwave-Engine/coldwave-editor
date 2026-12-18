/**
 * The file in front in the editor, with its text as the editor has it now (saved or not): what
 * Code's panes about "this file" read. Null with no text file in front.
 */
import { useEffect, useMemo, useReducer } from "react";
import { editorsFor, onEditorEvent, useEditorRegistry } from "@/editor/api";
import { useEditorStatus } from "@/editor/core/controller";

export function useFrontFile(): { path: string; text: string } | null {
  const path = useEditorStatus((s) => s.status?.path ?? null);
  const editors = useEditorRegistry((s) => s.editors);
  const [edits, edited] = useReducer((n: number) => n + 1, 0);
  useEffect(
    () =>
      onEditorEvent((e) => {
        if ((e.type === "docChanged" || e.type === "docOpened" || e.type === "docSaved") && e.path === path) edited();
      }),
    [path],
  );
  return useMemo(() => {
    // `editors` and `edits` say when to read again: an editor mounted, the text changed.
    if (!path || editors.size + edits < 0) return null;
    const editor = editorsFor(path)[0];
    return editor ? { path, text: editor.view.state.doc.toString() } : null;
  }, [path, editors, edits]);
}
