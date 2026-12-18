import { create } from "zustand";
import type { EditorView } from "@codemirror/view";

export const useUsagesStatus = create<{ text: string | null; owner: EditorView | null }>(() => ({
  text: null,
  owner: null,
}));
