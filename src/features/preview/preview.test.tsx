import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AndroidDevice } from "@/platform/ipc";
import type { OpenEditorTab } from "@/workbench/contributions";

const mocks = vi.hoisted(() => ({
  device: vi.fn(),
  openFile: vi.fn(),
  show: vi.fn(),
  tabs: [] as OpenEditorTab[],
  existingAction: vi.fn(),
  enabled: new Map<string, (() => boolean) | undefined>(),
  actions: new Map<string, (c: { arg?: unknown }) => unknown>(),
  viewDispose: vi.fn(),
  desktop: true,
  activeChange: undefined as (() => void) | undefined,
}));
vi.mock("@/platform/i18n", () => ({ tx: (s: string) => s }));
vi.mock("@/platform/project", async () => {
  const { create } = await import("zustand");
  return { useProject: create(() => ({ project: { root: "/one" } as { root: string } | null, opening: false })) };
});
vi.mock("@/platform/remote", async () => {
  const { create } = await import("zustand");
  return { useRemote: create(() => ({ session: null as object | null })) };
});
vi.mock("@/platform/actions", () => ({
  registerActions: (items: Array<{ id: string; enabled?: () => boolean; run: (c: { arg?: unknown }) => unknown }>) => {
    items.forEach((a) => {
      mocks.actions.set(a.id, a.run);
      mocks.enabled.set(a.id, a.enabled);
    });
    return () => items.forEach((a) => mocks.actions.delete(a.id));
  },
  executeActionOrThrow: async (id: string, arg?: unknown) => {
    if (mocks.actions.has(id)) await mocks.actions.get(id)!({ arg });
    else await mocks.existingAction(id, arg);
  },
}));
vi.mock("@/platform/ipc", () => ({
  isTauri: () => mocks.desktop,
  commands: { androidDevices: mocks.device },
  call: async (value: Promise<unknown>) => value,
}));
vi.mock("@/workbench/nativePluginViews", () => ({ registerNativePluginView: () => mocks.viewDispose }));
vi.mock("@/workbench/contributions", () => {
  const service = {
    openFile: mocks.openFile,
    openTabs: () => mocks.tabs,
    onActiveInputChange: (fn: () => void) => {
      mocks.activeChange = fn;
      return () => {
        mocks.activeChange = undefined;
      };
    },
  };
  return {
    useContributions: { getState: () => ({ editorKinds: [] }), subscribe: () => () => {} },
    editorService: () => service,
    maybeEditorService: () => service,
    toolWindowService: () => ({ show: mocks.show }),
    useToolWindowShown: () => true,
  };
});
vi.mock("@/ui", () => ({
  lazyComponent: () => () => null,
  Icon: () => null,
  Input: (props: import("react").InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
  Button: ({
    icon: _icon,
    size: _size,
    variant: _variant,
    ...props
  }: import("react").ButtonHTMLAttributes<HTMLButtonElement> & { icon?: string; size?: string; variant?: string }) => (
    <button type="button" {...props} />
  ),
}));

import { activate } from "./index";
import { PreviewWorkspace } from "./PreviewWorkspace";
import { discoverAndroid, refreshPreviewFiles, usePreview } from "./store";
import { localFilePath, previewFiles } from "./files";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";

let dispose: () => void;
const device = (serial: string, state = "device"): AndroidDevice => ({
  serial,
  state,
  model: "Pixel",
  product: null,
  device: null,
  transportId: null,
});
const tab = (path?: string, kind = "file"): OpenEditorTab => ({
  input: { kind, key: path ?? "private-browser", path },
  title: path ?? "Private",
  icon: "file",
  lastActive: 1,
});
function openTargets() {
  fireEvent.click(screen.getByRole("button", { name: "Choose target" }));
  fireEvent.click(screen.getByText("Device logs"));
}
const action = (id: string, arg?: unknown) => mocks.actions.get(id)!({ arg });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.actions.clear();
  mocks.enabled.clear();
  mocks.tabs = [];
  mocks.desktop = true;
  mocks.device.mockResolvedValue([]);
  mocks.openFile.mockResolvedValue(undefined);
  mocks.existingAction.mockResolvedValue(undefined);
  useProject.setState({ project: { root: "/one" } as never, opening: false });
  useRemote.setState({ session: null });
  dispose = activate();
});
afterEach(() => act(() => dispose()));

describe("Preview file routing", () => {
  it("filters non-file/virtual/private tabs, deduplicates paths and preserves source icons", () => {
    const files = previewFiles([
      tab("/a.png", "image"),
      tab("/a.png"),
      tab(undefined, "browser"),
      tab("jdt://class"),
      tab("https://example.com"),
      tab("C:\\a.md"),
      tab("/b.csv", "custom"),
    ]);
    expect(files.map((f) => f.path)).toEqual(["/a.png", "C:\\a.md", "/b.csv"]);
    expect(previewFiles(Array.from({ length: 60 }, (_, i) => tab("/" + i)))).toHaveLength(40);
    expect(localFilePath("\\\\server\\share\\file")).toBe(true);
    expect(localFilePath("relative.md")).toBe(false);
  });
  it("routes selected files through the existing editor service and rejects URI arguments", async () => {
    await action("preview.openFile", "/a.svg");
    expect(mocks.openFile).toHaveBeenCalledWith("/a.svg", { focus: true });
    await expect(action("preview.openFile", "https://example.com")).rejects.toThrow("Invalid preview");
    expect(mocks.openFile).toHaveBeenCalledTimes(1);
  });
  it("shows apps, simulators, devices and file previews without starting discovery", () => {
    mocks.tabs = [tab("/a.png")];
    render(<PreviewWorkspace />);
    openTargets();
    expect(screen.getByRole("region", { name: "Device Preview" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Device Preview frame" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Simulators" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Files & generated previews" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Open file|Browser|private|a.png/ })).toBeNull();
    expect(mocks.device).not.toHaveBeenCalled();
    expect(mocks.existingAction).not.toHaveBeenCalled();
  });
  it("clears a real action error on retry", async () => {
    mocks.show.mockImplementationOnce(() => {
      throw new Error("Logcat unavailable");
    });
    render(<PreviewWorkspace />);
    openTargets();
    fireEvent.click(screen.getByRole("button", { name: "Open Logcat" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not complete the Device Preview action");
    fireEvent.click(screen.getByRole("button", { name: "Open Logcat" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
describe("Explicit Android discovery", () => {
  it("lists backend device results only after an explicit action", async () => {
    mocks.device.mockResolvedValue([
      device("usb"),
      device("emulator-5554", "offline"),
      device("unauthorized", "unauthorized"),
      device("noperm", "no permissions"),
    ]);
    render(<PreviewWorkspace />);
    openTargets();
    expect(mocks.device).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Discover devices" }));
    expect(await screen.findByText("usb")).toBeVisible();
    expect(screen.getByText("Offline")).toBeVisible();
    expect(screen.getByText("Authorization required")).toBeVisible();
    expect(screen.getByText("Permission required")).toBeVisible();
    expect(mocks.device).toHaveBeenCalledTimes(1);
    expect(mocks.show).not.toHaveBeenCalled();
  });
  it("reports empty discovery and missing adb failures, and permits retry", async () => {
    render(<PreviewWorkspace />);
    openTargets();
    fireEvent.click(screen.getByRole("button", { name: "Discover devices" }));
    await waitFor(() =>
      expect(within(screen.getByRole("region", { name: "Android devices" })).getByRole("status")).toHaveTextContent(
        "No Android devices found",
      ),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Discover devices" })).toBeEnabled());
    mocks.device.mockRejectedValueOnce(new Error("adb missing"));
    fireEvent.click(screen.getByRole("button", { name: "Discover devices" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Check Android SDK platform-tools");
    await waitFor(() => expect(screen.getByRole("button", { name: "Discover devices" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Discover devices" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    await waitFor(() =>
      expect(within(screen.getByRole("region", { name: "Android devices" })).getByRole("status")).toHaveTextContent(
        "No Android devices",
      ),
    );
  });
  it("opens Logcat without pretending to select or start a device", async () => {
    await action("preview.openLogcat");
    expect(mocks.show).toHaveBeenCalledWith("logcat", true);
    expect(mocks.device).not.toHaveBeenCalled();
  });
  it("does not duplicate an in-flight discovery", async () => {
    let resolve!: (rows: AndroidDevice[]) => void;
    mocks.device.mockReturnValue(new Promise<AndroidDevice[]>((r) => (resolve = r)));
    const first = discoverAndroid();
    await discoverAndroid();
    expect(mocks.device).toHaveBeenCalledTimes(1);
    resolve([device("only")]);
    await first;
    expect(usePreview.getState().devices[0]?.serial).toBe("only");
  });
  it.each(["project", "remote", "dispose"] as const)("drops a late result after %s transition", async (transition) => {
    let resolve!: (rows: AndroidDevice[]) => void;
    mocks.device.mockReturnValueOnce(new Promise<AndroidDevice[]>((r) => (resolve = r)));
    const pending = discoverAndroid();
    if (transition === "project") useProject.setState({ project: { root: "/two" } as never });
    else if (transition === "remote") useRemote.setState({ session: {} as never });
    else dispose();
    resolve([device("stale")]);
    await pending;
    expect(usePreview.getState().devices).toEqual([]);
    expect(usePreview.getState().deviceStatus).toBe("idle");
  });
  it("does not let an older request replace a newer project's results", async () => {
    let resolve!: (rows: AndroidDevice[]) => void;
    mocks.device.mockReturnValueOnce(new Promise<AndroidDevice[]>((r) => (resolve = r)));
    const old = discoverAndroid();
    useProject.setState({ project: { root: "/two" } as never });
    mocks.device.mockResolvedValueOnce([device("new")]);
    await discoverAndroid();
    resolve([device("old")]);
    await old;
    expect(usePreview.getState().devices[0]?.serial).toBe("new");
  });
  it("blocks remote, absent-project and non-desktop discovery", async () => {
    useRemote.setState({ session: {} as never });
    await expect(discoverAndroid()).rejects.toThrow("local projects");
    useRemote.setState({ session: null });
    useProject.setState({ project: null });
    await expect(discoverAndroid()).rejects.toThrow("local projects");
    useProject.setState({ project: { root: "/one" } as never, opening: false });
    mocks.desktop = false;
    await expect(discoverAndroid()).rejects.toThrow("desktop app");
    expect(mocks.device).not.toHaveBeenCalled();
  });
  it("clears files/devices and hides local actions in a remote project", async () => {
    mocks.tabs = [tab("/a")];
    refreshPreviewFiles();
    await discoverAndroid();
    render(<PreviewWorkspace />);
    openTargets();
    act(() => useRemote.setState({ session: {} as never }));
    expect(screen.getByText("Device Preview is available for local projects only.")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(usePreview.getState().files).toEqual([]);
  });
  it("removes registered actions and native view on disposal", () => {
    expect(mocks.actions.size).toBe(16);
    expect(mocks.actions.has("preview.openViewer")).toBe(true);
    expect(mocks.actions.has("preview.resumeDisplayAgent")).toBe(true);
    expect(mocks.actions.has("preview.takeDisplayControl")).toBe(true);
    dispose();
    expect(mocks.actions.size).toBe(0);
    expect(mocks.viewDispose).toHaveBeenCalledTimes(1);
  });
});

describe("Opening transitions retain invalidation after failed project open", () => {
  it.each(["result", "error"] as const)(
    "does not publish a late %s when opening fails back to the same project object",
    async (outcome) => {
      const original = useProject.getState().project;
      let resolve!: (rows: AndroidDevice[]) => void;
      let reject!: (error: Error) => void;
      mocks.device.mockReturnValueOnce(
        new Promise<AndroidDevice[]>((yes, no) => {
          resolve = yes;
          reject = no;
        }),
      );
      const pending = discoverAndroid();
      useProject.setState({ opening: true });
      useProject.setState({ opening: false, project: original });
      expect(useProject.getState().project).toBe(original);
      if (outcome === "result") resolve([device("stale-after-failure")]);
      else reject(new Error("late failure"));
      await pending;
      expect(usePreview.getState().devices).toEqual([]);
      expect(usePreview.getState().deviceError).toBeNull();
      expect(usePreview.getState().deviceStatus).toBe("idle");
    },
  );
  it("rejects new work and disables action registrations while opening retains the old project", async () => {
    mocks.tabs = [tab("/a.png")];
    refreshPreviewFiles();
    useProject.setState({ opening: true });
    await expect(discoverAndroid()).rejects.toThrow("opening");
    await expect(action("preview.openFile", "/a.png")).rejects.toThrow("opening");
    expect(() => action("preview.openLogcat")).toThrow("opening");
    refreshPreviewFiles();
    expect(usePreview.getState().files).toEqual([]);
    expect(mocks.device).not.toHaveBeenCalled();
    expect(mocks.openFile).not.toHaveBeenCalled();
    expect(mocks.show).not.toHaveBeenCalled();
    for (const id of mocks.actions.keys())
      if (id !== "preview.stopDisplay") expect(mocks.enabled.get(id)?.()).toBe(false);
  });
  it("hides local controls during opening and restores them after failed open without auto discovery", () => {
    render(<PreviewWorkspace />);
    openTargets();
    act(() => useProject.setState({ opening: true }));
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("opening");
    act(() => useProject.setState({ opening: false }));
    openTargets();
    expect(screen.getByRole("button", { name: "Discover devices" })).toBeVisible();
    expect(mocks.device).not.toHaveBeenCalled();
    for (const id of mocks.actions.keys())
      if (id !== "preview.stopDisplay") expect(mocks.enabled.get(id)?.()).toBe(true);
  });
  it("keeps a newer discovery after returning from failed opening to the original object", async () => {
    const original = useProject.getState().project;
    let resolve!: (rows: AndroidDevice[]) => void;
    mocks.device.mockReturnValueOnce(
      new Promise<AndroidDevice[]>((yes) => {
        resolve = yes;
      }),
    );
    const old = discoverAndroid();
    useProject.setState({ opening: true });
    useProject.setState({ opening: false, project: original });
    mocks.device.mockResolvedValueOnce([device("new-after-failure")]);
    await discoverAndroid();
    resolve([device("old-after-failure")]);
    await old;
    expect(usePreview.getState().devices[0]?.serial).toBe("new-after-failure");
  });
});

it("resets pending discovery after a batched failed-open round trip", async () => {
  let resolve!: (rows: AndroidDevice[]) => void;
  mocks.device.mockReturnValueOnce(
    new Promise<AndroidDevice[]>((yes) => {
      resolve = yes;
    }),
  );
  render(<PreviewWorkspace />);
  openTargets();
  fireEvent.click(screen.getByRole("button", { name: "Discover devices" }));
  expect(screen.getByRole("button", { name: "Open Logcat" })).toBeDisabled();
  act(() => {
    useProject.setState({ opening: true });
    useProject.setState({ opening: false });
  });
  openTargets();
  expect(screen.getByRole("button", { name: "Discover devices" })).toBeEnabled();
  await act(async () => resolve([device("stale")]));
  expect(screen.queryByText("stale")).toBeNull();
});

it("resets pending discovery for a new session at the same root", async () => {
  let resolve!: (rows: AndroidDevice[]) => void;
  mocks.device.mockReturnValueOnce(
    new Promise<AndroidDevice[]>((yes) => {
      resolve = yes;
    }),
  );
  render(<PreviewWorkspace />);
  openTargets();
  fireEvent.click(screen.getByRole("button", { name: "Discover devices" }));
  const original = useProject.getState().project;
  act(() => useProject.setState({ project: { root: "/one" } as never }));
  expect(useProject.getState().project).not.toBe(original);
  openTargets();
  expect(screen.getByRole("button", { name: "Discover devices" })).toBeEnabled();
  await act(async () => resolve([device("stale")]));
  expect(screen.queryByText("stale")).toBeNull();
  expect(mocks.device).toHaveBeenCalledTimes(1);
});

it("resets launcher error for a new session at the same root", async () => {
  mocks.show.mockImplementationOnce(() => {
    throw new Error("Logcat unavailable");
  });
  render(<PreviewWorkspace />);
  openTargets();
  fireEvent.click(screen.getByRole("button", { name: "Open Logcat" }));
  expect(await screen.findByRole("alert")).toBeVisible();
  act(() => useProject.setState({ project: { root: "/one" } as never }));
  expect(screen.queryByRole("alert")).toBeNull();
  openTargets();
  expect(screen.getByRole("button", { name: "Open Logcat" })).toBeEnabled();
});
