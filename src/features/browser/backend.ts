import { call, commands, isTauri, nextRequestId } from "@/platform/ipc";
import type {
  BrowserProfileMode,
  BrowserArtifact,
  BrowserArtifactData,
  BrowserBounds,
  BrowserHandle,
  BrowserNavigation,
  BrowserSnapshot,
} from "./types";

import type { RunId } from "@/bindings";

export const browserBackend = {
  available: isTauri,
  capabilities: () => call(commands.browserCapabilities()),
  open: (url: string, bounds: BrowserBounds, mode: BrowserProfileMode) => call(commands.browserOpen(url, bounds, mode)),
  history: (query: string, limit: number) => call(commands.browserHistory(query, limit)),
  deleteHistory: (entryId: string) => call(commands.browserDeleteHistory(entryId)),
  clearHistory: () => call(commands.browserClearHistory()),
  clearSiteData: () => call(commands.browserClearSiteData()),
  status: (targetId: string) => call(commands.browserStatus(targetId)),
  navigate: (handle: BrowserHandle, navigation: BrowserNavigation) =>
    call(commands.browserNavigate(handle, navigation, nextRequestId())),
  bounds: (handle: BrowserHandle, bounds: BrowserBounds) => call(commands.browserSetBounds(handle.targetId, bounds)),
  zoom: (handle: BrowserHandle, zoom: number) => call(commands.browserSetZoom(handle, zoom)),
  focus: (handle: BrowserHandle) => call(commands.browserFocus(handle.targetId)),
  inspect: (handle: BrowserHandle) => call<BrowserSnapshot>(commands.browserInspect(handle, nextRequestId())),
  capture: (handle: BrowserHandle, snapshotId: string) =>
    call<BrowserArtifact>(commands.browserCapture(handle, snapshotId, nextRequestId())),
  artifact: (handle: BrowserHandle, artifactId: string) =>
    call<BrowserArtifactData>(commands.browserArtifact(handle.targetId, artifactId)),
  annotate: (handle: BrowserHandle, snapshotId: string, elementRef: string, note: string) =>
    call(commands.browserAnnotate(handle, snapshotId, elementRef, note)),
  resume: (handle: BrowserHandle) => call(commands.browserResume(handle.targetId)),
  takeover: (handle: BrowserHandle) => call(commands.browserTakeover(handle.targetId)),
  close: (targetId: string) => call(commands.browserClose(targetId)),
  prepareRun: (configId: string) => call(commands.browserPrepareRun(configId)),
  claimRun: (targetId: string, reservationId: string, expectedRunId: RunId) =>
    call(commands.browserClaimRun(targetId, reservationId, expectedRunId)),
  stopRun: (targetId: string, expectedRunId: RunId) => call(commands.browserStopPreview(targetId, expectedRunId)),
  readiness: (handle: BrowserHandle) => call(commands.browserReadiness(handle, nextRequestId())),
  staticUrl: (path: string) => call(commands.webUrl(path)),
};
