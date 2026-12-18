import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserBounds, BrowserSnapshot, BrowserTarget } from "./types";

const mocks = vi.hoisted(() => ({
  project: { root: "/project" },
  api: {
    available: vi.fn(),
    capabilities: vi.fn(),
    open: vi.fn(),
    status: vi.fn(),
    close: vi.fn(),
    bounds: vi.fn(),
    navigate: vi.fn(),
    inspect: vi.fn(),
    capture: vi.fn(),
    artifact: vi.fn(),
    takeover: vi.fn(),
    resume: vi.fn(),
    zoom: vi.fn(),
    annotate: vi.fn(),
    staticUrl: vi.fn(),
    prepareRun: vi.fn(),
    claimRun: vi.fn(),
    stopRun: vi.fn(),
    readiness: vi.fn(),
  },
  start: vi.fn(),
  stop: vi.fn(),
  notify: vi.fn(),
  thumbnail: vi.fn(),
  titles: vi.fn(),
}));
vi.mock("./captureThumbnail", () => ({ captureThumbnail: mocks.thumbnail }));
vi.mock("./backend", () => ({ browserBackend: mocks.api }));
vi.mock("@/workbench/messages", () => ({ confirm: vi.fn() }));
vi.mock("@/platform/i18n", () => ({ tx: (text: string) => text }));
vi.mock("@/platform/project", () => ({ useProject: { getState: () => ({ project: mocks.project }) } }));
vi.mock("@/workbench/contributions", () => ({
  notifications: () => ({ notify: mocks.notify }),
  notifyTabTitlesChanged: mocks.titles,
  runSessions: () => ({ start: mocks.start, stop: mocks.stop }),
}));
import {
  browserEntry,
  useBrowsers,
  refreshBrowserPolling,
  invalidateBrowserTargets,
  captureBrowser,
  closeAllBrowsers,
  closeBrowser,
  layoutBrowserView,
  navigateBrowser,
  registerBrowserView,
  startBrowserRun,
  stopBrowserRun,
  takeoverBrowser,
} from "./store";

import { resetBrowserSessions, useBrowserSessions } from "./sessions";

const visible: BrowserBounds = { x: 30, y: 80, width: 500, height: 320, visible: true };
let native: BrowserTarget;
function target(id = "target-1"): BrowserTarget {
  return {
    handle: { targetId: id, projectSessionId: "project-session", generation: 1, controlEpoch: 1 },
    ownerWindow: "main",
    url: "http://localhost:5173/",
    title: "Fixture",
    state: "ready",
    engine: "test",
    profileId: "isolated",
    profileMode: "private",
    canGoBack: false,
    canGoForward: false,
    control: "human",
    bounds: { ...visible, visible: false },
    zoom: 1,
    error: null,
    preview: { ownership: "attached", runConfigId: null, runId: null, state: "ready" },
  };
}
function snapshot(): BrowserSnapshot {
  return {
    handle: { ...native.handle },
    snapshotId: "snapshot-1",
    frameId: "frame-1",
    url: native.url,
    title: native.title,
    viewport: { width: 500, height: 320, deviceScaleFactor: 2, scrollX: 0, scrollY: 0 },
    nodes: [],
    console: [],
    truncated: false,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function openView(key = "browser:1", view = "view:1") {
  registerBrowserView(key, view, { url: native.url });
  await layoutBrowserView(key, view, visible, true);
}
async function flush() {
  // oxlint-disable-next-line no-await-in-loop -- drains the microtask queue one turn at a time
  for (let i = 0; i < 30; i++) await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  native = target();
  mocks.thumbnail.mockResolvedValue(undefined);
  mocks.project = { root: "/project" };
  resetBrowserSessions();
  mocks.api.available.mockReturnValue(true);
  mocks.api.capabilities.mockResolvedValue({ available: true });
  mocks.api.open.mockImplementation(async () => structuredClone(native));
  mocks.api.status.mockImplementation(async () => structuredClone(native));
  mocks.api.close.mockResolvedValue(undefined);
  mocks.api.bounds.mockImplementation(async (_handle, bounds: BrowserBounds) => {
    native = { ...native, bounds };
    return structuredClone(native);
  });
  mocks.api.navigate.mockImplementation(async (_handle, navigation) => {
    native = {
      ...native,
      url: navigation.type === "url" ? navigation.url : native.url,
      handle: { ...native.handle, generation: native.handle.generation + 1 },
    };
    return structuredClone(native);
  });
  mocks.api.inspect.mockImplementation(async () => snapshot());
  mocks.api.prepareRun.mockResolvedValue({ reservationId: "receipt-1", runConfigId: "config-1" });
  mocks.start.mockResolvedValue({ runId: 41, configId: "config-1", sessionId: "run-session" });
  mocks.api.claimRun.mockImplementation(async () => {
    native.preview = { ownership: "ownedRun", runConfigId: "config-1", runId: 41, state: "starting" };
    return structuredClone(native);
  });
  mocks.api.stopRun.mockImplementation(async () => {
    native.preview = { ...native.preview!, state: "stopped" };
  });
  mocks.api.readiness.mockImplementation(async () => {
    native.preview = { ...native.preview!, state: "ready" };
    return structuredClone(native);
  });
});
afterEach(async () => {
  await closeAllBrowsers();
  vi.useRealTimers();
});

describe("Browser target lifecycle", () => {
  it("shows desktop-only state without creating a fake browser", async () => {
    mocks.api.available.mockReturnValue(false);
    await openView();
    expect(browserEntry("browser:1")?.unsupported).toBe(true);
    expect(mocks.api.open).not.toHaveBeenCalled();
  });
  it("shares one target across splits and closes a late open after the tab closes", async () => {
    const pending = deferred<BrowserTarget>();
    mocks.api.open.mockReturnValue(pending.promise);
    registerBrowserView("browser:1", "one", { url: native.url });
    const first = layoutBrowserView("browser:1", "one", visible, true);
    const second = layoutBrowserView("browser:1", "two", visible, true);
    await flush();
    expect(mocks.api.open).toHaveBeenCalledTimes(1);
    await closeBrowser("browser:1");
    pending.resolve(native);
    await Promise.all([first, second]);
    expect(browserEntry("browser:1")).toBeUndefined();
    expect(mocks.api.close).toHaveBeenCalledWith("target-1");
  });
  it.each([false, true])("converges delayed visibility changes to %s", async (lastVisible) => {
    await openView();
    const initial = lastVisible;
    if (!initial) await layoutBrowserView("browser:1", "view:1", { ...visible, visible: false }, true);
    mocks.api.bounds.mockClear();
    const pending = deferred<BrowserTarget>();
    mocks.api.bounds.mockImplementationOnce(async (_handle, bounds: BrowserBounds) => {
      const response = await pending.promise;
      native = { ...response, bounds };
      return structuredClone(native);
    });
    const first = layoutBrowserView("browser:1", "view:1", { ...visible, visible: !lastVisible }, true);
    await flush();
    const second = layoutBrowserView("browser:1", "view:1", { ...visible, visible: initial }, true);
    pending.resolve(native);
    await Promise.all([first, second]);
    expect(mocks.api.bounds).toHaveBeenCalledTimes(2);
    expect(native.bounds.visible).toBe(lastVisible);
    expect(browserEntry("browser:1")?.target?.bounds.visible).toBe(lastVisible);
  });
  it("still corrects geometry when a delayed ACK belongs to an older control epoch", async () => {
    await openView();
    const pending = deferred<BrowserTarget>();
    const old = structuredClone(native);
    mocks.api.bounds.mockImplementationOnce(async (_handle, bounds: BrowserBounds) => {
      await pending.promise;
      native.bounds = bounds;
      return { ...old, bounds };
    });
    const hide = layoutBrowserView("browser:1", "view:1", { ...visible, visible: false }, true);
    await flush();
    mocks.api.takeover.mockImplementation(async () => {
      native.handle.controlEpoch++;
      return structuredClone(native);
    });
    await takeoverBrowser("browser:1");
    const show = layoutBrowserView("browser:1", "view:1", visible, true);
    pending.resolve(old);
    await Promise.all([hide, show]);
    expect(native.bounds.visible).toBe(true);
    expect(browserEntry("browser:1")?.target?.handle.controlEpoch).toBe(2);
  });
  it("ignores cleanup from a previous lifetime of the same editor key", async () => {
    const dispose = registerBrowserView("browser:1", "view:1", { url: native.url });
    await layoutBrowserView("browser:1", "view:1", visible, true);
    await closeBrowser("browser:1");
    native = target("target-2");
    await openView();
    dispose();
    await flush();
    expect(browserEntry("browser:1")?.surfaceOwner).toBe("view:1");
    expect(native.bounds.visible).toBe(true);
  });
  it("does not let an old navigation overwrite a reopened editor", async () => {
    await openView();
    const pending = deferred<BrowserTarget>();
    mocks.api.navigate.mockReturnValueOnce(pending.promise);
    const navigating = navigateBrowser("browser:1", { type: "reload" });
    await flush();
    await closeBrowser("browser:1");
    native = target("target-2");
    await openView();
    pending.resolve(target("target-1"));
    await navigating;
    expect(browserEntry("browser:1")?.target?.handle.targetId).toBe("target-2");
  });
  it("drops a capture when human takeover invalidates its generation", async () => {
    await openView();
    const pending = deferred<{ artifactId: string }>();
    mocks.api.capture.mockReturnValue(pending.promise);
    const capture = captureBrowser("browser:1");
    await flush();
    mocks.api.takeover.mockImplementation(async () => {
      native.handle.controlEpoch++;
      return structuredClone(native);
    });
    await takeoverBrowser("browser:1");
    pending.resolve({ artifactId: "artifact-1" });
    mocks.api.artifact.mockResolvedValue({});
    await capture;
    expect(browserEntry("browser:1")?.capture).toBeNull();
  });
  it("detaches attached and owned servers on close without stopping them", async () => {
    await openView();
    await closeBrowser("browser:1");
    native.preview = { ownership: "ownedRun", runId: 41, runConfigId: "config-1", state: "ready" };
    await openView();
    await closeBrowser("browser:1");
    expect(mocks.api.stopRun).not.toHaveBeenCalled();
    expect(mocks.stop).not.toHaveBeenCalled();
  });
});

describe("Browser run ownership", () => {
  it("marks an attached ready document ready without navigating or claiming its server", async () => {
    native.preview!.state = "starting";
    await openView();
    await vi.advanceTimersByTimeAsync(600);
    expect(browserEntry("browser:1")?.target?.preview?.state).toBe("ready");
    expect(mocks.api.readiness).toHaveBeenCalled();
    expect(mocks.api.navigate).not.toHaveBeenCalled();
    expect(mocks.api.claimRun).not.toHaveBeenCalled();
  });
  it("does not start a process if the project changes while preparing the receipt", async () => {
    await openView();
    const receipt = deferred<{ reservationId: string; runConfigId: string }>();
    mocks.api.prepareRun.mockReturnValue(receipt.promise);
    const starting = startBrowserRun("browser:1", "config-1");
    await flush();
    mocks.project = { root: "/other" };
    receipt.resolve({ reservationId: "receipt-1", runConfigId: "config-1" });
    await starting;
    expect(mocks.start).not.toHaveBeenCalled();
    expect(mocks.api.claimRun).not.toHaveBeenCalled();
  });
  it("claims the exact new process and stops only that owned process", async () => {
    await openView();
    await stopBrowserRun("browser:1");
    expect(mocks.api.stopRun).not.toHaveBeenCalled();
    await startBrowserRun("browser:1", "config-1");
    expect(mocks.start).toHaveBeenCalledWith("config-1", {
      requireLocal: true,
      launchParams: { "browser.preview": "receipt-1" },
    });
    expect(mocks.api.claimRun).toHaveBeenCalledWith("target-1", "receipt-1", 41);
    await stopBrowserRun("browser:1");
    expect(mocks.api.stopRun).toHaveBeenCalledWith("target-1", 41);
    expect(mocks.stop).not.toHaveBeenCalled();
  });
  it("recovers a slow server and stops retrying after it is ready", async () => {
    await openView();
    mocks.api.navigate.mockImplementation(async () => {
      native.handle.generation++;
      native.state = mocks.api.navigate.mock.calls.length < 3 ? "failed" : "ready";
      return structuredClone(native);
    });
    await startBrowserRun("browser:1", "config-1");
    await vi.advanceTimersByTimeAsync(6000);
    expect(browserEntry("browser:1")?.target?.preview?.state).toBe("ready");
    const calls = mocks.api.navigate.mock.calls.length;
    await vi.advanceTimersByTimeAsync(6000);
    expect(mocks.api.navigate).toHaveBeenCalledTimes(calls);
  });
  it("ends startup retries at30seconds and never retries attached servers", async () => {
    await openView();
    await vi.advanceTimersByTimeAsync(6000);
    expect(mocks.api.navigate).not.toHaveBeenCalled();
    mocks.api.navigate.mockImplementation(async () => {
      native.state = "failed";
      native.handle.generation++;
      return structuredClone(native);
    });
    await startBrowserRun("browser:1", "config-1");
    await vi.advanceTimersByTimeAsync(31000);
    expect(browserEntry("browser:1")?.error).toContain("30 seconds");
    const calls = mocks.api.navigate.mock.calls.length;
    await vi.advanceTimersByTimeAsync(6000);
    expect(mocks.api.navigate).toHaveBeenCalledTimes(calls);
  });
  it("cancels startup retries when the user navigates", async () => {
    await openView();
    await startBrowserRun("browser:1", "config-1");
    await navigateBrowser("browser:1", { type: "url", url: "localhost:5173/other" });
    const calls = mocks.api.navigate.mock.calls.length;
    native.state = "failed";
    await vi.advanceTimersByTimeAsync(6000);
    expect(mocks.api.navigate).toHaveBeenCalledTimes(calls);
  });

  it("backs off status polling exponentially on repeated backend errors and resets on recovery", async () => {
    await openView();
    mocks.api.status.mockRejectedValue(new Error("bridge busy"));
    const count = () => mocks.api.status.mock.calls.length;
    const base = count();

    // First failing poll at 600ms
    await vi.advanceTimersByTimeAsync(600);
    expect(count()).toBe(base + 1);
    // Next poll backs off to 1200ms (does not fire at 600ms)
    await vi.advanceTimersByTimeAsync(600);
    expect(count()).toBe(base + 1);
    await vi.advanceTimersByTimeAsync(600);
    expect(count()).toBe(base + 2);
    // Next poll backs off to 2400ms
    await vi.advanceTimersByTimeAsync(2399);
    expect(count()).toBe(base + 2);
    mocks.api.status.mockResolvedValue(structuredClone(native));
    await vi.advanceTimersByTimeAsync(1);
    expect(count()).toBe(base + 3);
    // Recovered: back to normal 600ms cadence
    await vi.advanceTimersByTimeAsync(600);
    expect(count()).toBe(base + 4);
  });
});

describe("Browser profile modes", () => {
  it.each([true, false])("chooses an explicit default from persistent capability %s", async (supported) => {
    mocks.api.capabilities.mockResolvedValue({ available: true, persistentProfiles: supported });
    await openView();
    expect(mocks.api.open).toHaveBeenCalledWith(
      native.url,
      { ...visible, visible: false },
      supported ? "workspace" : "private",
    );
  });
  it("keeps an explicit Private choice on remembered-capable hosts", async () => {
    mocks.api.capabilities.mockResolvedValue({ available: true, persistentProfiles: true });
    registerBrowserView("browser:1", "view:1", { mode: "private" });
    await layoutBrowserView("browser:1", "view:1", visible, true);
    await navigateBrowser("browser:1", { type: "url", url: native.url });
    expect(mocks.api.open).toHaveBeenCalledWith(native.url, { ...visible, visible: false }, "private");
  });
  it("does not silently fall back from an explicit remembered request", async () => {
    mocks.api.capabilities.mockResolvedValue({ available: true, persistentProfiles: false });
    mocks.api.open.mockRejectedValue(new Error("remembered browser profiles are unavailable on this host"));
    registerBrowserView("browser:1", "view:1", { url: native.url, mode: "workspace" });
    await layoutBrowserView("browser:1", "view:1", visible, true);
    expect(mocks.api.open).toHaveBeenCalledExactlyOnceWith(native.url, { ...visible, visible: false }, "workspace");
    expect(browserEntry("browser:1")?.error).toBe("remembered browser profiles are unavailable on this host");
  });
  it("invalidates pending captures only for targets closed by a workspace reset", async () => {
    native.profileMode = "workspace";
    await openView();
    const pending = deferred<{ artifactId: string }>();
    mocks.api.capture.mockReturnValue(pending.promise);
    const capturing = captureBrowser("browser:1");
    await flush();
    native = { ...target("private-target"), profileMode: "private" };
    await openView("browser:private", "view:private");
    invalidateBrowserTargets(["target-1"]);
    mocks.api.artifact.mockResolvedValue({ artifact: { artifactId: "stale-capture" } });
    pending.resolve({ artifactId: "stale-capture" });
    await capturing;
    expect(browserEntry("browser:1")?.capture).toBeNull();
    expect(browserEntry("browser:1")?.target?.state).toBe("closed");
    expect(browserEntry("browser:private")?.target?.state).toBe("ready");
  });
  it("invalidates an externally closed target on polling instead of retaining a ready surface", async () => {
    await openView();
    mocks.api.capture.mockResolvedValue({ artifactId: "captured" });
    mocks.api.artifact.mockResolvedValue({ artifact: { artifactId: "captured" }, base64: "fixture" });
    await captureBrowser("browser:1");
    expect(browserEntry("browser:1")?.capture).toBeTruthy();
    mocks.api.status.mockRejectedValue(Object.assign(new Error("browser target is closed"), { kind: "notFound" }));
    await vi.advanceTimersByTimeAsync(600);
    expect(browserEntry("browser:1")?.target?.state).toBe("closed");
    expect(browserEntry("browser:1")?.target?.bounds.visible).toBe(false);
    expect(browserEntry("browser:1")?.capture).toBeNull();
    expect(browserEntry("browser:1")?.snapshot).toBeNull();
    const calls = mocks.api.status.mock.calls.length;
    await vi.advanceTimersByTimeAsync(1800);
    expect(mocks.api.status).toHaveBeenCalledTimes(calls);
  });
});

describe("remembered history invalidation", () => {
  it("invalidates once per ready target generation without treating status or control changes as visits", async () => {
    native.profileMode = "workspace";
    await openView();
    expect(useBrowserSessions.getState().historyRevision).toBe(1);
    await vi.advanceTimersByTimeAsync(600);
    native.handle.controlEpoch++;
    native.state = "loading";
    await vi.advanceTimersByTimeAsync(600);
    native.state = "ready";
    await vi.advanceTimersByTimeAsync(600);
    expect(useBrowserSessions.getState().historyRevision).toBe(1);
    native.state = "loading";
    await navigateBrowser("browser:1", { type: "url", url: "http://localhost:5173/next" });
    expect(useBrowserSessions.getState().historyRevision).toBe(1);
    native.state = "ready";
    await vi.advanceTimersByTimeAsync(600);
    expect(useBrowserSessions.getState().historyRevision).toBe(2);
    await vi.advanceTimersByTimeAsync(1200);
    expect(useBrowserSessions.getState().historyRevision).toBe(2);
  });
  it("never invalidates remembered history for Private page navigation", async () => {
    await openView();
    await navigateBrowser("browser:1", { type: "url", url: "http://localhost:5173/private" });
    await vi.advanceTimersByTimeAsync(1200);
    expect(useBrowserSessions.getState().historyRevision).toBe(0);
  });
});

describe("bounded idle observation", () => {
  it("backs off hidden idle targets and avoids unchanged state publications", async () => {
    await openView();
    await layoutBrowserView("browser:1", "view:1", { ...visible, visible: false }, false);
    let publications = 0;
    const unsubscribe = useBrowsers.subscribe(() => publications++);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.api.status).toHaveBeenCalledTimes(4);
    expect(publications).toBe(0);
    unsubscribe();
    await closeBrowser("browser:1");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.api.status).toHaveBeenCalledTimes(4);
  });
  it("refreshes immediately when shown and still observes hidden owned runs", async () => {
    await openView();
    await layoutBrowserView("browser:1", "view:1", { ...visible, visible: false }, false);
    await vi.advanceTimersByTimeAsync(6000);
    expect(mocks.api.status).not.toHaveBeenCalled();
    native.title = "Background navigation";
    await layoutBrowserView("browser:1", "view:1", visible, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.api.status).toHaveBeenCalledTimes(1);
    expect(browserEntry("browser:1")?.target?.title).toBe("Background navigation");
    native.preview = { ownership: "ownedRun", runConfigId: "r", runId: 1, state: "ready" };
    await vi.advanceTimersByTimeAsync(600);
    await layoutBrowserView("browser:1", "view:1", { ...visible, visible: false }, false);
    mocks.api.status.mockClear();
    await vi.advanceTimersByTimeAsync(6000);
    expect(mocks.api.status).toHaveBeenCalledTimes(10);
  });
  it("keeps loading targets fast while hidden", async () => {
    native.state = "loading";
    await openView();
    await layoutBrowserView("browser:1", "view:1", { ...visible, visible: false }, false);
    await vi.advanceTimersByTimeAsync(6000);
    expect(mocks.api.status).toHaveBeenCalledTimes(10);
  });
  it("coalesces a visibility wake behind an in-flight poll", async () => {
    await openView();
    const pending = deferred<BrowserTarget>();
    mocks.api.status.mockImplementationOnce(() => pending.promise);
    await vi.advanceTimersByTimeAsync(600);
    await layoutBrowserView("browser:1", "view:1", { ...visible, visible: false }, false);
    await layoutBrowserView("browser:1", "view:1", visible, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.api.status).toHaveBeenCalledTimes(1);
    pending.resolve(structuredClone(native));
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.api.status).toHaveBeenCalledTimes(2);
  });
});

it("backs off a hidden window without requiring an animation frame and wakes on return", async () => {
  await openView();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  try {
    refreshBrowserPolling("browser:1");
    await vi.advanceTimersByTimeAsync(6000);
    expect(mocks.api.status).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    refreshBrowserPolling("browser:1");
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.api.status).toHaveBeenCalledTimes(1);
  } finally {
    hidden.mockRestore();
  }
});

it.each(["navigate", "run"])("wakes hidden idle observation for explicit %s tasks", async (kind) => {
  await openView();
  await layoutBrowserView("browser:1", "view:1", { ...visible, visible: false }, false);
  await vi.advanceTimersByTimeAsync(6000);
  expect(mocks.api.status).not.toHaveBeenCalled();
  if (kind === "navigate") {
    mocks.api.navigate.mockImplementationOnce(async () => {
      native = { ...native, state: "loading" };
      return structuredClone(native);
    });
    await navigateBrowser("browser:1", { type: "reload" });
  } else await startBrowserRun("browser:1", "config-1");
  // Navigation performs its own freshness preflight; count the subsequent observer only.
  mocks.api.status.mockClear();
  await vi.advanceTimersByTimeAsync(600);
  expect(mocks.api.status).toHaveBeenCalledTimes(1);
});

describe("cached Browser tab preview lifecycle", () => {
  const thumbnail = "data:image/png;base64,small";
  const prepare = async () => {
    await openView();
    mocks.api.capture.mockResolvedValue({ artifactId: "capture-1" });
    mocks.api.artifact.mockResolvedValue({ artifact: { artifactId: "capture-1" }, base64: "cached-png" });
    mocks.thumbnail.mockResolvedValue(thumbnail);
    mocks.titles.mockClear();
  };
  it("generates a thumbnail only after explicit capture and refreshes tooltip metadata without bounds churn", async () => {
    await prepare();
    expect(mocks.thumbnail).not.toHaveBeenCalled();
    await captureBrowser("browser:1");
    await flush();
    expect(mocks.thumbnail).toHaveBeenCalledExactlyOnceWith("cached-png");
    expect(browserEntry("browser:1")?.previewImage).toBe(thumbnail);
    expect(mocks.titles).toHaveBeenCalledTimes(1);
    mocks.titles.mockClear();
    await layoutBrowserView("browser:1", "view:1", { ...visible, x: 40 }, true);
    expect(mocks.titles).not.toHaveBeenCalled();
    native.url = "http://localhost:5173/second";
    await vi.advanceTimersByTimeAsync(600);
    expect(mocks.titles).toHaveBeenCalledTimes(1);
  });
  it.each(["generation", "controlEpoch"] as const)("clears a cached thumbnail after %s changes", async (field) => {
    await prepare();
    await captureBrowser("browser:1");
    await flush();
    native.handle[field]++;
    await vi.advanceTimersByTimeAsync(600);
    expect(browserEntry("browser:1")?.previewImage).toBeUndefined();
  });
  it.each(["close", "replace", "navigate"])(
    "does not attach an asynchronously resized capture after %s",
    async (change) => {
      await prepare();
      const pending = deferred<string>();
      mocks.thumbnail.mockReturnValueOnce(pending.promise);
      await captureBrowser("browser:1");
      if (change === "close") await closeBrowser("browser:1");
      else if (change === "replace") {
        await closeBrowser("browser:1");
        await openView();
      } else await navigateBrowser("browser:1", { type: "url", url: "http://localhost:5173/new" });
      pending.resolve(thumbnail);
      await flush();
      expect(browserEntry("browser:1")?.previewImage).toBeUndefined();
    },
  );
});
