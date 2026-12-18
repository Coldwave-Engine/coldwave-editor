import { create } from "zustand";
import type { EditorView } from "@codemirror/view";
import type { Text } from "@codemirror/state";
import type { HierarchyRefactoring, HierarchyMembers, Pos } from "@/bindings";

export interface HierarchyRequest {
  seq: number;
  view: EditorView;
  kind: HierarchyRefactoring;
  doc: number;
  pos: Pos;
  /** The document `pos` refers to. */
  text: Text;
  info: HierarchyMembers;
}

export const useHierarchyDialog = create<{ request: HierarchyRequest | null }>(() => ({ request: null }));
