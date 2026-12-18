/** What the Assets dock shows: the game's files, where each came from (Sources), or Make. */
import { create } from "zustand";

export type AssetsMode = "files" | "sources" | "make";

/** The mode, and whether Sources shows the credits for export in its right pane. */
export const useAssetsMode = create<{ mode: AssetsMode; credits: boolean }>(() => ({ mode: "files", credits: false }));

export function showAssets(mode: AssetsMode) {
  useAssetsMode.setState({ mode });
}

/** Sources, with the credits for export in its right pane (or without). */
export function showCredits(on: boolean) {
  useAssetsMode.setState(on ? { mode: "sources", credits: true } : { credits: false });
}
