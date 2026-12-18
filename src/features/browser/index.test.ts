import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EditorInput } from "@/workbench/contributions";

const mocks = vi.hoisted(() => ({
  project: { root: "/fixture" },
  remote: null as { host: string } | null,
  api: { history: vi.fn() },
  actions: [] as { id: string; run: (context: { arg?: unknown }) => unknown }[],
  openInput: vi.fn<(input: EditorInput) => Promise<void>>(),
  kind: vi.fn(),
}));
vi.mock("@/platform/actions", () => ({
  registerActions: (actions: typeof mocks.actions) => {
    mocks.actions = actions;
    return () => {};
  },
}));
vi.mock("@/platform/i18n", () => ({ tx: (text: string) => text }));
vi.mock("@/platform/project", () => ({
  useProject: { getState: () => ({ project: mocks.project }), subscribe: () => () => {} },
}));
vi.mock("@/platform/remote", () => ({ useRemote: { getState: () => ({ session: mocks.remote }) } }));
vi.mock("@/ui", () => ({ lazyComponent: () => () => null, copyText: vi.fn() }));
vi.mock("@/workbench/contributions", () => ({
  editorService: () => ({ openInput: mocks.openInput }),
  registerEditorKind: (kind: unknown) => {
    mocks.kind(kind);
    return () => {};
  },
  registerMenuGroup: () => () => {},
  notifyTabTitlesChanged: vi.fn(),
  notifications: () => ({ notify: vi.fn() }),
  runSessions: () => undefined,
}));
vi.mock("@/workbench/messages", () => ({ confirm: vi.fn() }));
vi.mock("./backend", () => ({ browserBackend: mocks.api }));
vi.mock("./context", () => ({ activateBrowserContext: () => () => {}, attachBrowserContext: vi.fn() }));

import { activate } from "./index";
import { registerBrowserView, closeBrowser, browserEntry } from "./store";
import { useNativePluginViews } from "@/workbench/nativePluginViews";
import { useBrowserSessions } from "./sessions";

let dispose: () => void;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.remote = null;
  mocks.api.history.mockResolvedValue([]);
  mocks.openInput.mockResolvedValue(undefined);
  dispose = activate();
  registerBrowserView("browser:source", "view:source", { url: "http://localhost:5173/fixture" });
  useBrowserSessions.setState({
    history: [
      {
        id: "entry-1",
        url: "http://localhost:5173/history",
        title: "Fixture",
        visitedAt: 1700000000000,
        visitCount: 1,
      },
    ],
  });
});
afterEach(() => dispose());

describe("Browser editor retention", () => {
  it("does not opt into disk session restoration", () => {
    expect(mocks.kind).toHaveBeenCalledWith(expect.objectContaining({ kind: "browser", restorable: false }));
  });
  it.each([
    { id: "browser.open", arg: undefined },
    { id: "browser.open", arg: { showHistory: true } },
    { id: "browser.open", arg: { url: "http://localhost:5173/private", mode: "private" } },
    { id: "browser.open", arg: { url: "http://localhost:5173/remembered", mode: "workspace" } },
    { id: "browser.previewFile", arg: "/fixture/index.html" },
    { id: "browser.newPrivate", arg: { key: "browser:source" } },
    { id: "browser.newRemembered", arg: { key: "browser:source" } },
    { id: "browser.reopenHistory", arg: { key: "browser:source", entryId: "entry-1" } },
  ])("$id excludes its input from Recently Closed", async ({ id, arg }) => {
    const action = mocks.actions.find((action) => action.id === id);
    expect(action).toBeDefined();
    await action!.run({ arg });
    expect(mocks.openInput).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: "browser", retainInRecentlyClosed: false }),
      { focus: true },
    );
  });
});

describe("Browser workspace provider", () => {
  it("registers and disposes the host-owned native landing", () => {
    expect(useNativePluginViews.getState().providers.has("browser.workspace")).toBe(true);
    dispose();
    dispose = () => {};
    expect(useNativePluginViews.getState().providers.has("browser.workspace")).toBe(false);
  });
  it("can search and reopen history without an active Browser tab", async () => {
    await closeBrowser("browser:source");
    const reopen = mocks.actions.find((action) => action.id === "browser.reopenHistory")!;
    await reopen.run({ arg: { entryId: "entry-1" } });
    expect(mocks.openInput).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { url: "http://localhost:5173/history" },
        retainInRecentlyClosed: false,
      }),
      { focus: true },
    );
    await mocks.actions.find((action) => action.id === "browser.searchHistory")!.run({ arg: { query: "fixture" } });
    expect(mocks.api.history).toHaveBeenCalledExactlyOnceWith("fixture", 100);
  });
  it("rejects remote workspace history before IPC", () => {
    mocks.remote = { host: "synthetic-remote" };
    expect(() => mocks.actions.find((action) => action.id === "browser.refreshHistory")!.run({})).toThrow(
      "Browser Preview is available for local projects only.",
    );
    expect(mocks.api.history).not.toHaveBeenCalled();
  });
  it("opens an empty history view without starting a native page", async () => {
    await mocks.actions.find((action) => action.id === "browser.open")!.run({ arg: { showHistory: true } });
    expect(mocks.openInput.mock.calls[0]![0].data).toEqual({ showHistory: true });
    registerBrowserView("browser:history", "view:history", { showHistory: true });
    expect(browserEntry("browser:history")?.sessions).toBe(true);
    expect(browserEntry("browser:history")?.target).toBeNull();
  });
});

it("provides cached tab metadata without opening or inspecting a page", () => {
  const kind = mocks.kind.mock.calls[0]![0] as { tooltip(input: EditorInput): unknown };
  expect(kind.tooltip({ kind: "browser", key: "browser:source" })).toEqual(
    expect.objectContaining({
      title: "Browser",
      description: "http://localhost:5173/fixture\nNot opened",
      badge: "Session",
    }),
  );
  expect(mocks.openInput).not.toHaveBeenCalled();
  expect(mocks.api.history).not.toHaveBeenCalled();
});
