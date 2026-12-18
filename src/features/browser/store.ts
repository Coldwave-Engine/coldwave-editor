import { create } from "zustand";
import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { notifications, notifyTabTitlesChanged, runSessions } from "@/workbench/contributions";
import { captureThumbnail } from "./captureThumbnail";
import { sameBrowserTabPreview } from "./tabPreview";
import { browserBackend } from "./backend";
import { invalidateBrowserHistory } from "./sessions";
import { browserErrorText } from "./errors";
import { DEFAULT_VIEWPORT, previewUrl, sameBounds, type BrowserViewport } from "./geometry";
import type {
  BrowserArtifactData,
  BrowserBounds,
  BrowserInputData,
  BrowserNavigation,
  BrowserSnapshot,
  BrowserTarget,
} from "./types";

interface BrowserView {
  shown: boolean;
  bounds: BrowserBounds;
}
export interface BrowserEntry {
  key: string;
  epoch: number;
  source: BrowserInputData;
  target: BrowserTarget | null;
  error: string | null;
  busy: boolean;
  opening: boolean;
  unsupported: boolean;
  viewport: BrowserViewport;
  inspector: boolean;
  details: boolean;
  sessions: boolean;
  snapshot: BrowserSnapshot | null;
  selectedRef: string | null;
  note: string;
  capture: BrowserArtifactData | null;
  previewImage?: string;
  attached: boolean;
  surfaceOwner: string | null;
  views: Record<string, BrowserView>;
}
export const useBrowsers = create<{ entries: Record<string, BrowserEntry> }>(() => ({ entries: {} }));

const historyGenerations = new Map<string, { targetId: string; generation: number }>();
const tasks = new Map<string, Promise<unknown>>();
const layouts = new Map<string, Promise<void>>();
const pending = new Map<string, Promise<void>>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const polling = new Map<string, number>();
const pollFailures = new Map<string, number>();
const wakeAfterPoll = new Set<string>();
const epochs = new Map<string, number>();
const startups = new Map<
  string,
  { runId: number; url: string; controlEpoch: number; deadline: number; nextAttempt: number }
>();

function update(key: string, patch: Partial<BrowserEntry>) {
  const previous = browserEntry(key);
  useBrowsers.setState((s) => {
    const entry = s.entries[key];
    return entry
      ? {
          entries: {
            ...s.entries,
            [key]: { ...entry, ...patch, ...(patch.capture === null ? { previewImage: undefined } : {}) },
          },
        }
      : s;
  });
  const next = browserEntry(key);
  if (previous && next && !sameBrowserTabPreview(previous, next)) notifyTabTitlesChanged();
}
export function browserEntry(key: string): BrowserEntry | undefined {
  return useBrowsers.getState().entries[key];
}
function current(key: string, epoch: number) {
  return epochs.get(key) === epoch && !!browserEntry(key);
}
function accept(key: string, target: BrowserTarget, epoch: number, layout = false) {
  if (!current(key, epoch)) return;
  const previousEntry = browserEntry(key)!;
  const previousDelay = pollDelay(previousEntry);
  const previous = previousEntry.target;
  if (
    previous?.handle.targetId === target.handle.targetId &&
    (previous.handle.generation > target.handle.generation || previous.handle.controlEpoch > target.handle.controlEpoch)
  ) {
    if (layout) update(key, { target: { ...previous, bounds: target.bounds } });
    return;
  }
  const changed =
    previous &&
    (previous.handle.targetId !== target.handle.targetId ||
      previous.handle.projectSessionId !== target.handle.projectSessionId ||
      previous.handle.generation !== target.handle.generation ||
      previous.handle.controlEpoch !== target.handle.controlEpoch);
  const next = previous && !layout ? { ...target, bounds: previous.bounds } : target;
  if (JSON.stringify(previous) !== JSON.stringify(next))
    update(key, {
      target: next,
      ...(changed ? { snapshot: null, capture: null, selectedRef: null, attached: false } : {}),
    });
  const updated = browserEntry(key)!;
  if (pollDelay(updated) !== previousDelay) schedule(key, pollDelay(updated) < previousDelay);
  if (target.profileMode === "workspace" && target.state === "ready") {
    const recorded = historyGenerations.get(key);
    if (recorded?.targetId !== target.handle.targetId || recorded.generation !== target.handle.generation) {
      historyGenerations.set(key, { targetId: target.handle.targetId, generation: target.handle.generation });
      invalidateBrowserHistory();
    }
  }
}
function visibleView(entry: BrowserEntry) {
  return Object.values(entry.views).some((view) => view.shown && view.bounds.visible);
}
function pollDelay(entry: BrowserEntry) {
  const target = entry.target;
  const active =
    (visibleView(entry) && (typeof document === "undefined" || !document.hidden)) ||
    entry.busy ||
    startups.has(entry.key) ||
    target?.state === "opening" ||
    target?.state === "loading" ||
    (target?.preview?.ownership === "ownedRun" && target.preview.state !== "stopped");
  if (!active) return 15_000;
  const failures = pollFailures.get(entry.key) ?? 0;
  return failures > 0 ? Math.min(15_000, 600 * 2 ** Math.min(failures, 5)) : 600;
}
function schedule(key: string, immediate = false) {
  clearTimeout(timers.get(key));
  timers.delete(key);
  const entry = browserEntry(key);
  if (!entry?.target || entry.target.state === "closed") return;
  if (polling.get(key) === entry.epoch) {
    if (immediate) wakeAfterPoll.add(key);
    return;
  }
  timers.set(
    key,
    setTimeout(() => void poll(key), immediate ? 0 : pollDelay(entry)),
  );
}
export function refreshBrowserPolling(key: string) {
  schedule(key, typeof document === "undefined" || !document.hidden);
}
async function poll(key: string) {
  timers.delete(key);
  const entry = browserEntry(key);
  if (!entry?.target) return;
  const epoch = entry.epoch;
  if (polling.get(key) === epoch) return;
  polling.set(key, epoch);
  try {
    const target = await browserBackend.status(entry.target.handle.targetId);
    if (!current(key, epoch)) return;
    pollFailures.delete(key);
    accept(key, target, epoch);
    if (target.state === "closed") {
      invalidateBrowserTargets([target.handle.targetId]);
      return;
    }
    if (!startups.has(key) && target.state === "ready" && target.preview?.state === "starting") {
      const ready = await browserBackend.readiness(target.handle).catch(() => null);
      if (ready && current(key, epoch)) accept(key, ready, epoch);
    } else await checkStartup(key, target, epoch);
  } catch (error) {
    if (current(key, epoch)) {
      if (error && typeof error === "object" && "kind" in error && error.kind === "notFound")
        invalidateBrowserTargets([entry.target.handle.targetId]);
      else {
        pollFailures.set(key, (pollFailures.get(key) ?? 0) + 1);
        update(key, { error: browserErrorText(error) });
      }
    }
  } finally {
    if (polling.get(key) === epoch) {
      polling.delete(key);
      if (current(key, epoch)) schedule(key, wakeAfterPoll.delete(key));
    }
  }
}
async function checkStartup(key: string, target: BrowserTarget, epoch: number) {
  const startup = startups.get(key);
  if (!startup || !current(key, epoch)) return;
  if (
    target.preview?.ownership !== "ownedRun" ||
    target.preview.runId !== startup.runId ||
    target.preview.state !== "starting" ||
    target.url !== startup.url ||
    target.handle.controlEpoch !== startup.controlEpoch
  ) {
    startups.delete(key);
    return;
  }
  if (Date.now() >= startup.deadline) {
    startups.delete(key);
    update(key, { error: tx("Preview did not become ready within 30 seconds. Check the run output and reload.") });
    return;
  }
  if (target.state === "ready") {
    const ready = await browserBackend.readiness(target.handle).catch(() => null);
    if (!current(key, epoch) || startups.get(key) !== startup) return;
    if (ready) {
      accept(key, ready, epoch);
      if (ready.preview?.state === "ready") {
        update(key, { error: null });
        startups.delete(key);
        return;
      }
    }
  }
  if (
    Date.now() < startup.nextAttempt ||
    browserEntry(key)?.busy ||
    target.state === "loading" ||
    target.state === "opening"
  )
    return;
  startup.nextAttempt = Date.now() + 2_000;
  const reloaded = await browserBackend.navigate(target.handle, { type: "reload" });
  if (current(key, epoch) && startups.get(key) === startup) accept(key, reloaded, epoch);
}
function ensureBrowser(key: string, source: BrowserInputData): BrowserEntry {
  const existing = browserEntry(key);
  if (existing) return existing;
  epochs.set(key, (epochs.get(key) ?? 0) + 1);
  const entry: BrowserEntry = {
    key,
    epoch: epochs.get(key)!,
    source,
    target: null,
    error: null,
    busy: false,
    opening: false,
    unsupported: false,
    viewport: { ...DEFAULT_VIEWPORT },
    inspector: false,
    details: false,
    sessions: source.showHistory === true,
    snapshot: null,
    selectedRef: null,
    note: "",
    capture: null,
    attached: false,
    surfaceOwner: null,
    views: {},
  };
  useBrowsers.setState((s) => ({ entries: { ...s.entries, [key]: entry } }));
  return entry;
}
async function open(key: string, bounds: BrowserBounds) {
  if (pending.has(key)) return pending.get(key);
  const entry = browserEntry(key);
  if (!entry || entry.target || entry.opening || (!entry.source.url && !entry.source.path)) return;
  const epoch = epochs.get(key)!;
  update(key, { opening: true, error: null });
  const task = (async () => {
    try {
      if (!browserBackend.available()) {
        update(key, { unsupported: true, error: tx("Browser Preview requires the desktop app.") });
        return;
      }
      const capabilities = await browserBackend.capabilities();
      if (!current(key, epoch)) return;
      if (!capabilities.available) {
        update(key, {
          unsupported: true,
          error: capabilities.reason
            ? browserErrorText(capabilities.reason)
            : tx("Browser Preview is unavailable on this platform."),
        });
        return;
      }
      const url = entry.source.path ? await browserBackend.staticUrl(entry.source.path) : previewUrl(entry.source.url!);
      const mode = entry.source.mode ?? (capabilities.persistentProfiles ? "workspace" : "private");
      const target = await browserBackend.open(url, { ...bounds, visible: false }, mode);
      if (!current(key, epoch)) {
        await browserBackend.close(target.handle.targetId);
        return;
      }
      update(key, { source: { ...entry.source, mode: target.profileMode } });
      accept(key, target, epoch, true);
      await syncBounds(key);
      schedule(key);
    } catch (error) {
      if (current(key, epoch)) update(key, { error: browserErrorText(error) });
    } finally {
      if (current(key, epoch)) update(key, { opening: false });
    }
  })();
  pending.set(key, task);
  await task;
  if (pending.get(key) === task) pending.delete(key);
}
export function registerBrowserView(key: string, viewId: string, source: BrowserInputData) {
  const epoch = ensureBrowser(key, source).epoch;
  return () => {
    const entry = browserEntry(key);
    if (!entry || !current(key, epoch)) return;
    const views = { ...entry.views };
    delete views[viewId];
    const owner =
      entry.surfaceOwner === viewId ? (Object.keys(views).find((id) => views[id]?.shown) ?? null) : entry.surfaceOwner;
    update(key, { views, surfaceOwner: owner });
    void syncBounds(key);
  };
}
export async function layoutBrowserView(key: string, viewId: string, bounds: BrowserBounds, shown: boolean) {
  const entry = browserEntry(key);
  if (!entry) return;
  const wasVisible = visibleView(entry);
  const views = { ...entry.views, [viewId]: { bounds, shown } };
  const ownerVisible = entry.surfaceOwner && views[entry.surfaceOwner]?.shown;
  const surfaceOwner = ownerVisible
    ? entry.surfaceOwner
    : shown
      ? viewId
      : (Object.keys(views).find((id) => views[id]?.shown) ?? null);
  update(key, { views, surfaceOwner });
  if (!entry.target) await open(key, bounds);
  else await syncBounds(key);
  const latest = browserEntry(key);
  if (entry.target && latest && wasVisible !== visibleView(latest)) schedule(key, visibleView(latest));
}
export async function claimBrowserView(key: string, viewId: string) {
  if (!browserEntry(key)?.views[viewId]) return;
  update(key, { surfaceOwner: viewId });
  await syncBounds(key);
}
async function syncBounds(key: string): Promise<void> {
  const epoch = epochs.get(key);
  const previous = layouts.get(key) ?? Promise.resolve();
  const task = previous
    .catch(() => {})
    .then(async () => {
      const entry = browserEntry(key);
      if (!entry?.target || entry.target.state === "closed" || epoch === undefined || !current(key, epoch)) return;
      const view = entry.surfaceOwner ? entry.views[entry.surfaceOwner] : undefined;
      const bounds = view?.bounds ?? { ...entry.target.bounds, visible: false };
      if (sameBounds(entry.target.bounds, bounds)) return;
      try {
        const target = await browserBackend.bounds(entry.target.handle, bounds);
        accept(key, target, epoch, true);
      } catch (error) {
        if (current(key, epoch)) update(key, { error: browserErrorText(error) });
      }
    });
  layouts.set(key, task);
  await task;
  if (layouts.get(key) === task) layouts.delete(key);
}
export function browserTask(key: string, run: (entry: BrowserEntry) => Promise<void>): Promise<void> {
  const epoch = epochs.get(key);
  const previous = tasks.get(key) ?? Promise.resolve();
  const task = previous
    .catch(() => {})
    .then(async () => {
      const entry = browserEntry(key);
      if (!entry || epoch === undefined || !current(key, epoch)) return;
      update(key, { busy: true, error: null, attached: false });
      schedule(key);
      try {
        await run(entry);
      } catch (error) {
        if (current(key, epoch)) update(key, { error: browserErrorText(error) });
      } finally {
        if (current(key, epoch)) {
          update(key, { busy: false });
          schedule(key);
        }
      }
    });
  tasks.set(key, task);
  return task.finally(() => {
    if (tasks.get(key) === task) tasks.delete(key);
  });
}
export function navigateBrowser(key: string, navigation: BrowserNavigation) {
  startups.delete(key);
  return browserTask(key, async (entry) => {
    const normalized =
      navigation.type === "url" ? { type: "url" as const, url: previewUrl(navigation.url) } : navigation;
    if (!entry.target) {
      if (normalized.type !== "url") return;
      update(key, { source: { url: normalized.url, mode: entry.source.mode } });
      const view = entry.surfaceOwner ? entry.views[entry.surfaceOwner] : undefined;
      if (view) await open(key, view.bounds);
      return;
    }
    const target = await browserBackend.status(entry.target.handle.targetId);
    if (!current(key, entry.epoch)) return;
    accept(key, await browserBackend.navigate(target.handle, normalized), entry.epoch);
    if (!current(key, entry.epoch)) return;
    update(key, {
      source: { url: normalized.type === "url" ? normalized.url : target.url, mode: target.profileMode },
      snapshot: null,
      capture: null,
      selectedRef: null,
    });
  });
}
export function changeBrowserViewport(key: string, viewport: BrowserViewport) {
  startups.delete(key);
  update(key, { viewport, snapshot: null, capture: null });
}
export function toggleBrowserInspector(key: string, show?: boolean) {
  const entry = browserEntry(key);
  if (entry) {
    const inspector = show ?? !entry.inspector;
    update(key, { inspector, ...(inspector ? { sessions: false } : {}) });
  }
}
export function selectBrowserNode(key: string, elementRef: string) {
  const entry = browserEntry(key);
  if (entry?.snapshot?.nodes.some((node) => node.elementRef === elementRef))
    update(key, { selectedRef: elementRef, attached: false });
}
export function setBrowserNote(key: string, note: string) {
  update(key, { note: note.slice(0, 2000), attached: false });
}
export function inspectBrowser(key: string) {
  return browserTask(key, async (entry) => {
    if (!entry.target) return;
    await syncBounds(key);
    if (!current(key, entry.epoch)) return;
    const target = await browserBackend.status(entry.target.handle.targetId);
    accept(key, target, entry.epoch);
    if (!current(key, entry.epoch)) return;
    const snapshot = await browserBackend.inspect(target.handle);
    const latest = browserEntry(key)?.target?.handle;
    if (
      current(key, entry.epoch) &&
      latest?.targetId === snapshot.handle.targetId &&
      latest.generation === snapshot.handle.generation &&
      latest.controlEpoch === snapshot.handle.controlEpoch
    )
      update(key, { snapshot, selectedRef: snapshot.nodes[0]?.elementRef ?? null, capture: null });
  });
}
export function captureBrowser(key: string) {
  return browserTask(key, async (entry) => {
    if (!entry.target) return;
    await syncBounds(key);
    if (!current(key, entry.epoch)) return;
    const target = await browserBackend.status(entry.target.handle.targetId);
    accept(key, target, entry.epoch);
    if (!current(key, entry.epoch)) return;
    const snapshot = await browserBackend.inspect(target.handle);
    const artifact = await browserBackend.capture(snapshot.handle, snapshot.snapshotId);
    const capture = await browserBackend.artifact(snapshot.handle, artifact.artifactId);
    const latest = browserEntry(key)?.target?.handle;
    if (
      current(key, entry.epoch) &&
      latest?.targetId === snapshot.handle.targetId &&
      latest.generation === snapshot.handle.generation &&
      latest.controlEpoch === snapshot.handle.controlEpoch
    ) {
      update(key, { snapshot, capture, previewImage: undefined });
      void captureThumbnail(capture.base64).then((previewImage) => {
        const latestEntry = browserEntry(key);
        if (current(key, entry.epoch) && latestEntry?.capture === capture) update(key, { previewImage });
      });
    }
  });
}
export function annotateBrowser(key: string) {
  return browserTask(key, async (entry) => {
    if (!entry.snapshot || !entry.selectedRef) return;
    await browserBackend.annotate(entry.snapshot.handle, entry.snapshot.snapshotId, entry.selectedRef, entry.note);
  });
}
export function zoomBrowser(key: string, zoom: number) {
  return browserTask(key, async (entry) => {
    if (!entry.target || !Number.isFinite(zoom)) return;
    accept(key, await browserBackend.zoom(entry.target.handle, Math.max(0.5, Math.min(2, zoom))), entry.epoch);
  });
}
export async function takeoverBrowser(key: string) {
  const entry = browserEntry(key);
  if (entry?.target) accept(key, await browserBackend.takeover(entry.target.handle), entry.epoch);
}
export async function closeBrowser(key: string) {
  epochs.set(key, (epochs.get(key) ?? 0) + 1);
  clearTimeout(timers.get(key));
  timers.delete(key);
  polling.delete(key);
  pollFailures.delete(key);
  wakeAfterPoll.delete(key);
  pending.delete(key);
  tasks.delete(key);
  layouts.delete(key);
  startups.delete(key);
  historyGenerations.delete(key);
  const target = browserEntry(key)?.target;
  useBrowsers.setState((s) => {
    const entries = { ...s.entries };
    delete entries[key];
    return { entries };
  });
  if (target && target.state !== "closed")
    await browserBackend.close(target.handle.targetId).catch((error: unknown) =>
      notifications().notify({
        level: "error",
        title: tx("Could not close Browser Preview"),
        body: browserErrorText(error),
      }),
    );
}
export function closeAllBrowsers() {
  return Promise.all(Object.keys(useBrowsers.getState().entries).map(closeBrowser));
}

export function toggleBrowserSessions(key: string) {
  const entry = browserEntry(key);
  if (entry) update(key, { sessions: !entry.sessions, inspector: false, details: false });
}

export function invalidateBrowserTargets(targetIds: readonly string[]) {
  for (const entry of Object.values(useBrowsers.getState().entries)) {
    if (!entry.target || !targetIds.includes(entry.target.handle.targetId)) continue;
    const epoch = (epochs.get(entry.key) ?? entry.epoch) + 1;
    epochs.set(entry.key, epoch);
    tasks.delete(entry.key);
    layouts.delete(entry.key);
    pending.delete(entry.key);
    clearTimeout(timers.get(entry.key));
    timers.delete(entry.key);
    pollFailures.delete(entry.key);
    wakeAfterPoll.delete(entry.key);
    startups.delete(entry.key);
    historyGenerations.delete(entry.key);
    update(entry.key, {
      epoch,
      busy: false,
      error: null,
      snapshot: null,
      capture: null,
      selectedRef: null,
      attached: false,
      target: { ...entry.target, state: "closed", bounds: { ...entry.target.bounds, visible: false } },
    });
  }
}

export function toggleBrowserDetails(key: string) {
  const entry = browserEntry(key);
  if (entry) update(key, { details: !entry.details });
}
export function startBrowserRun(key: string, configId: string) {
  return browserTask(key, async (entry) => {
    const service = runSessions();
    if (!entry.target || !service) throw new Error(tx("Enter the preview URL before running."));
    if (entry.target.preview?.ownership === "ownedRun" && entry.target.preview.state !== "stopped")
      throw new Error(tx("Stop this preview's current run before starting another."));
    const project = useProject.getState().project;
    const receipt = await browserBackend.prepareRun(configId);
    if (
      !current(key, entry.epoch) ||
      useProject.getState().project !== project ||
      browserEntry(key)?.target?.handle.targetId !== entry.target.handle.targetId
    )
      return;
    const run = await service.start(configId, {
      requireLocal: true,
      launchParams: { "browser.preview": receipt.reservationId },
    });
    if (!current(key, entry.epoch) || useProject.getState().project !== project) return;
    const target = await browserBackend.claimRun(entry.target.handle.targetId, receipt.reservationId, run.runId);
    accept(key, target, entry.epoch);
    if (!current(key, entry.epoch)) return;
    startups.set(key, {
      runId: run.runId,
      url: target.url,
      controlEpoch: target.handle.controlEpoch,
      deadline: Date.now() + 30_000,
      nextAttempt: Date.now() + 2_000,
    });
    accept(key, await browserBackend.navigate(target.handle, { type: "reload" }), entry.epoch);
  });
}
export function stopBrowserRun(key: string) {
  startups.delete(key);
  return browserTask(key, async (entry) => {
    const preview = entry.target?.preview;
    if (!entry.target || preview?.ownership !== "ownedRun" || preview.runId === null)
      throw new Error(tx("Attached servers cannot be stopped from this preview."));
    await browserBackend.stopRun(entry.target.handle.targetId, preview.runId);
    accept(key, await browserBackend.status(entry.target.handle.targetId), entry.epoch);
  });
}

export function resumeBrowser(key: string) {
  return browserTask(key, async (entry) => {
    if (entry.target) accept(key, await browserBackend.resume(entry.target.handle), entry.epoch);
  });
}
