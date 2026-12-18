import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  tabs: [] as import("@/workbench/contributions").OpenEditorTab[],
  open: vi.fn(),
  current: true,
  listeners: new Set<() => void>(),
}));
vi.mock("@/platform/i18n", () => ({ tx: (s: string) => s }));
vi.mock("@/platform/actions", () => ({ registerActions: vi.fn(() => () => {}) }));
vi.mock("@/platform/project", () => ({
  useProject: {
    subscribe: (fn: () => void) => {
      m.listeners.add(fn);
      return () => {
        m.listeners.delete(fn);
      };
    },
  },
}));
vi.mock("@/platform/remote", () => ({ useRemote: { subscribe: () => () => {} } }));
vi.mock("./store", () => ({
  capturePreviewScope: () => {
    if (!m.current) throw new Error("local project required");
    return {};
  },
  previewScopeCurrent: () => m.current,
  canPreviewProject: () => m.current,
  usePreview: { subscribe: () => () => {} },
}));
vi.mock("@/workbench/contributions", () => ({
  editorService: () => ({ openTabs: () => m.tabs, openInput: m.open }),
  useContributions: {
    getState: () => ({
      editorKinds: new Map([
        ["image", {}],
        ["pluginEditor", {}],
      ]),
    }),
  },
}));
import { currentDisplayFiles, openDisplayViewer } from "./displayFileActions";
beforeEach(() => {
  vi.clearAllMocks();
  m.current = true;
  m.listeners.clear();
  m.tabs = [
    {
      input: { key: "one", kind: "image", path: "/p/a.png", data: { owned: "live" } },
      title: "Image",
      icon: "file",
      lastActive: 1,
    },
  ];
  m.open.mockResolvedValue(undefined);
});
it("opens exact live provider input without reconstructing or bypassing its data", async () => {
  expect(currentDisplayFiles()[0]?.status).toBe("ready");
  await openDisplayViewer("one");
  expect(m.open.mock.calls[0]?.[0]).toBe(m.tabs[0]!.input);
  expect(m.open.mock.calls[0]?.[1].focus).toBe(true);
  expect(m.listeners.size).toBe(0);
});
it("rejects stale tab keys and unsupported PDF/video instead of opening hex", async () => {
  await expect(openDisplayViewer("gone")).rejects.toThrow();
  m.tabs[0]!.input.path = "/p/a.pdf";
  await expect(openDisplayViewer("one")).rejects.toThrow();
  expect(m.open).not.toHaveBeenCalled();
});
it("aborts pending focus/admission if project scope changes", async () => {
  let finish!: () => void;
  m.open.mockImplementation(
    () =>
      new Promise<void>((r) => {
        finish = r;
      }),
  );
  const pending = openDisplayViewer("one");
  const signal = m.open.mock.calls[0]![1].signal as AbortSignal;
  m.current = false;
  m.listeners.forEach((fn) => fn());
  expect(signal.aborted).toBe(true);
  finish();
  await pending;
  expect(m.listeners.size).toBe(0);
});
it("blocks remote/closed scope and cleans subscriptions on provider failure", async () => {
  m.current = false;
  expect(currentDisplayFiles()).toEqual([]);
  await expect(openDisplayViewer("one")).rejects.toThrow();
  m.current = true;
  m.open.mockRejectedValue(new Error("provider closed"));
  await expect(openDisplayViewer("one")).rejects.toThrow("provider closed");
  expect(m.listeners.size).toBe(0);
});
