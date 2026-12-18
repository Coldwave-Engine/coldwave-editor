import type { EditorView } from "@codemirror/view";
import { create } from "zustand";
import { registerActions } from "@/platform/actions";
import { lazyWhen } from "@/ui";

export interface Request {
  view: EditorView;
  paste: (text: string, linewise: boolean) => void;
}

export const usePasteHistory = create<{ request: Request | null; seq: number }>(() => ({ request: null, seq: 0 }));
let commands: { paste: (text?: string) => void; remove: () => void } | null = null;

export function registerPasteHistoryActions() {
  return registerActions([
    {
      id: "editor.pasteHistory.paste",
      title: "Paste",
      hidden: true,
      when: "pasteHistoryOpen",
      keyWhen: "pasteHistoryListFocus",
      run: ({ arg }) => commands?.paste(typeof arg === "string" ? arg : undefined),
    },
    {
      id: "editor.pasteHistory.remove",
      title: "Delete",
      hidden: true,
      when: "pasteHistoryOpen",
      keyWhen: "pasteHistoryListFocus",
      run: () => commands?.remove(),
    },
  ]);
}

export function openPasteHistory(view: EditorView, paste: Request["paste"]) {
  usePasteHistory.setState((s) => ({ request: { view, paste }, seq: s.seq + 1 }));
}

export function bindPasteHistoryCommands(next: typeof commands): () => void {
  commands = next;
  return () => {
    if (commands === next) commands = null;
  };
}
export const PasteHistoryDialogHost = lazyWhen(
  () => usePasteHistory((s) => s.request !== null),
  () => import("./PasteHistoryView").then((m) => m.PasteHistoryDialogHost),
);
