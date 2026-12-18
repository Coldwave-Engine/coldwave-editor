import { create } from "zustand";
export const useInsightUi = create<{ libraryOpen: boolean; saveTarget: string | null }>(() => ({
  libraryOpen: false,
  saveTarget: null,
}));
