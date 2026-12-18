import type { BrowserProfileMode } from "@/bindings";

export type {
  BrowserArtifact,
  BrowserArtifactContent as BrowserArtifactData,
  BrowserBounds,
  BrowserClearResult,
  BrowserHandle,
  BrowserHistoryEntry,
  BrowserNavigation,
  BrowserProfileMode,
  BrowserSnapshot,
  BrowserTarget,
} from "@/bindings";

export interface BrowserInputData {
  url?: string;
  path?: string;
  mode?: BrowserProfileMode;
  showHistory?: boolean;
}

export const BROWSER_KIND = "browser";
