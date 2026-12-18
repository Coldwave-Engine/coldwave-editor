import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserHistoryEntry } from "./types";

const mocks = vi.hoisted(() => ({
  project: { root: "/one" },
  confirm: vi.fn(),
  api: {
    available: vi.fn(),
    capabilities: vi.fn(),
    history: vi.fn(),
    deleteHistory: vi.fn(),
    clearHistory: vi.fn(),
    clearSiteData: vi.fn(),
  },
}));
vi.mock("@/platform/project", () => ({ useProject: { getState: () => ({ project: mocks.project }) } }));
vi.mock("@/platform/i18n", () => ({ tx: (text: string) => text }));
vi.mock("@/workbench/messages", () => ({ confirm: mocks.confirm }));
vi.mock("./backend", () => ({ browserBackend: mocks.api }));
import {
  clearBrowserHistory,
  clearBrowserSiteData,
  deleteBrowserHistory,
  loadBrowserSessions,
  resetBrowserSessions,
  searchBrowserHistory,
  useBrowserSessions,
} from "./sessions";

const page = (id: string): BrowserHistoryEntry => ({
  id,
  url: "http://localhost:5173/" + id,
  title: id,
  visitedAt: 1700000000000,
  visitCount: 1,
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.project = { root: "/one" };
  resetBrowserSessions();
  mocks.api.available.mockReturnValue(true);
  mocks.api.capabilities.mockResolvedValue({ available: true, persistentProfiles: true });
  mocks.api.history.mockResolvedValue([page("a"), page("b")]);
  mocks.confirm.mockResolvedValue(true);
  mocks.api.clearSiteData.mockResolvedValue({ profileId: "workspace-profile", closedTargetIds: ["workspace-target"] });
});
describe("Browser workspace sessions", () => {
  it("loads the native capability without inventing remembered support", async () => {
    mocks.api.capabilities.mockResolvedValue({ available: true, persistentProfiles: false });
    await loadBrowserSessions();
    expect(useBrowserSessions.getState().persistentProfiles).toBe(false);
  });
  it("ignores a capability response after a workspace switch", async () => {
    const pending = deferred<{ available: boolean; persistentProfiles: boolean }>();
    mocks.api.capabilities.mockReturnValue(pending.promise);
    const task = loadBrowserSessions();
    mocks.project = { root: "/two" };
    resetBrowserSessions();
    pending.resolve({ available: true, persistentProfiles: true });
    await task;
    expect(useBrowserSessions.getState().persistentProfiles).toBeNull();
  });
  it("bounds searches and rejects older query responses", async () => {
    const old = deferred<BrowserHistoryEntry[]>();
    mocks.api.history.mockReturnValueOnce(old.promise);
    const first = searchBrowserHistory("a");
    mocks.api.history.mockResolvedValueOnce([page("b")]);
    await searchBrowserHistory("b");
    old.resolve([page("stale")]);
    await first;
    expect(useBrowserSessions.getState().history).toEqual([page("b")]);
    expect(mocks.api.history).toHaveBeenLastCalledWith("b", 100);
    await searchBrowserHistory("x".repeat(400));
    expect(mocks.api.history).toHaveBeenLastCalledWith("x".repeat(256), 100);
    await searchBrowserHistory("界".repeat(256));
    expect(mocks.api.history).toHaveBeenLastCalledWith("界".repeat(85), 100);
  });
  it("does not publish history from another workspace", async () => {
    const pending = deferred<BrowserHistoryEntry[]>();
    mocks.api.history.mockReturnValue(pending.promise);
    const task = searchBrowserHistory();
    mocks.project = { root: "/two" };
    resetBrowserSessions();
    pending.resolve([page("old-workspace")]);
    await task;
    expect(useBrowserSessions.getState().history).toEqual([]);
  });
  it("deletes an exact entry without allowing an old search to restore it", async () => {
    await searchBrowserHistory();
    const old = deferred<BrowserHistoryEntry[]>();
    mocks.api.history.mockReturnValue(old.promise);
    const searching = searchBrowserHistory();
    await deleteBrowserHistory("a");
    old.resolve([page("a"), page("b")]);
    await searching;
    expect(mocks.api.deleteHistory).toHaveBeenCalledExactlyOnceWith("a");
    expect(useBrowserSessions.getState().history).toEqual([page("b")]);
    await deleteBrowserHistory("missing");
    expect(mocks.api.deleteHistory).toHaveBeenCalledTimes(1);
  });
  it("does not clear anything when confirmation is cancelled", async () => {
    mocks.confirm.mockResolvedValue(false);
    await clearBrowserHistory();
    expect(mocks.api.clearHistory).not.toHaveBeenCalled();
    expect(mocks.api.clearSiteData).not.toHaveBeenCalled();
  });
  it("rechecks the workspace after confirmation before clearing", async () => {
    const answer = deferred<boolean>();
    mocks.confirm.mockReturnValue(answer.promise);
    const task = clearBrowserSiteData();
    mocks.project = { root: "/two" };
    resetBrowserSessions();
    answer.resolve(true);
    expect(await task).toBeNull();
    expect(mocks.api.clearSiteData).not.toHaveBeenCalled();
  });
  it("clears history separately from site data and prevents pending search resurrection", async () => {
    const old = deferred<BrowserHistoryEntry[]>();
    mocks.api.history.mockReturnValue(old.promise);
    const searching = searchBrowserHistory();
    await clearBrowserHistory();
    old.resolve([page("stale")]);
    await searching;
    expect(mocks.api.clearHistory).toHaveBeenCalledExactlyOnceWith();
    expect(mocks.api.clearSiteData).not.toHaveBeenCalled();
    expect(useBrowserSessions.getState().history).toEqual([]);
    expect(mocks.confirm.mock.calls[0]![0].message).toContain("for all time");
  });
  it("returns the host clear result and keeps remembered history", async () => {
    await searchBrowserHistory();
    expect(await clearBrowserSiteData()).toEqual({
      profileId: "workspace-profile",
      closedTargetIds: ["workspace-target"],
    });
    expect(mocks.api.clearHistory).not.toHaveBeenCalled();
    expect(useBrowserSessions.getState().history).toEqual([page("a"), page("b")]);
    expect(mocks.confirm.mock.calls[0]![0].message).toContain("Private previews and browsing history stay unchanged");
  });
  it("drops a clear result after a workspace switch", async () => {
    const pending = deferred<{ profileId: string; closedTargetIds: string[] }>();
    mocks.api.clearSiteData.mockReturnValue(pending.promise);
    const task = clearBrowserSiteData();
    await Promise.resolve();
    mocks.project = { root: "/two" };
    resetBrowserSessions();
    pending.resolve({ profileId: "old", closedTargetIds: ["old-target"] });
    expect(await task).toBeNull();
    expect(useBrowserSessions.getState().notice).toBeNull();
  });
});
