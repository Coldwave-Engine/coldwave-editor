import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeAction, registerAction } from "@/platform/actions";
import { setContext } from "@/platform/context";
import { emitLocalIdeEvent } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { provideEditorService, provideNotificationService } from "@/workbench/contributions";
import { NotebookWorkspace } from "./Workspace";
import { registerNotebookWorkspaceActions, useNotebookWorkspace } from "./workspaceActions";

const api = vi.hoisted(() => ({
  files: vi.fn(),
  picker: vi.fn(),
  openFile: vi.fn(),
  notify: vi.fn(),
  template: vi.fn(),
}));
vi.mock("@/platform/dialog", () => ({ open: api.picker }));
vi.mock("@/platform/ipc", async (original) => {
  const module = await original<typeof import("@/platform/ipc")>();
  return { ...module, commands: { ...module.commands, findFiles: api.files } };
});
const ok = <T,>(data: T) => ({ status: "ok" as const, data });
const file = (name: string) => ({ path: "/fixture/" + name, relPath: name, score: 1, indices: [] });
let dispose: () => void;
let disposeTemplate: () => void;
beforeEach(() => {
  vi.clearAllMocks();
  setContext("projectOpen", true);
  useRemote.setState({ session: null });
  useProject.setState({ opening: false });
  useProject.setState({ project: { root: "/fixture", name: "Fixture", trusted: true, isGit: false, settings: {} } });
  useNotebookWorkspace.setState({ revision: 0 });
  api.files.mockResolvedValue(ok([file("analysis.ipynb")]));
  api.picker.mockResolvedValue(null);
  provideEditorService({
    openFile: api.openFile,
    openInput: vi.fn(),
    activePath: () => null,
    activeCursor: () => null,
    saveAll: vi.fn(),
  });
  provideNotificationService({ notify: api.notify });
  dispose = registerNotebookWorkspaceActions();
  disposeTemplate = registerAction({ id: "templates.newFromTemplate", title: "Template", run: api.template });
});
afterEach(() => {
  dispose();
  disposeTemplate();
});

describe("Notebook sidebar workspace", () => {
  it("lists indexed notebooks without opening documents or starting Python", async () => {
    api.files.mockResolvedValue(ok([file("analysis.ipynb"), file("analysis.ipynb"), file("ipynb.txt")]));
    render(<NotebookWorkspace />);
    expect(await screen.findByRole("button", { name: "analysis.ipynb" })).toBeVisible();
    expect(screen.getAllByRole("button", { name: "analysis.ipynb" })).toHaveLength(1);
    expect(screen.queryByText("ipynb.txt")).toBeNull();
    expect(api.files).toHaveBeenCalledWith(".ipynb", 200);
    expect(api.openFile).not.toHaveBeenCalled();
    expect(api.picker).not.toHaveBeenCalled();
    expect(api.template).not.toHaveBeenCalled();
  });
  it("caps rendered results even if a backend returns more than requested", async () => {
    api.files.mockResolvedValue(ok(Array.from({ length: 220 }, (_, i) => file(i + ".ipynb"))));
    render(<NotebookWorkspace />);
    await screen.findByRole("button", { name: "199.ipynb" });
    expect(screen.queryByRole("button", { name: "200.ipynb" })).toBeNull();
  });
  it("routes a selected file through the existing notebook file provider", async () => {
    render(<NotebookWorkspace />);
    fireEvent.click(await screen.findByRole("button", { name: "analysis.ipynb" }));
    await waitFor(() => expect(api.openFile).toHaveBeenCalledWith("/fixture/analysis.ipynb", { focus: true }));
    expect(api.picker).not.toHaveBeenCalled();
  });
  it("opens the shared new-file flow with valid nbformat content and no temporary text document", async () => {
    render(<NotebookWorkspace />);
    fireEvent.click(screen.getByRole("button", { name: "New Notebook…" }));
    await waitFor(() => expect(api.template).toHaveBeenCalledOnce());
    const arg = api.template.mock.calls[0]![0].arg;
    expect(arg.directory).toBe("/fixture");
    expect(arg.template.extension).toBe("ipynb");
    const content = JSON.parse(arg.template.kinds[0].body);
    expect(content).toMatchObject({
      nbformat: 4,
      nbformat_minor: 5,
      cells: [{ cell_type: "code", execution_count: null, outputs: [], source: [] }],
    });
    expect(api.openFile).not.toHaveBeenCalled();
  });
  it("honors file-picker cancellation and rejects non-notebook paths", async () => {
    await executeAction("notebook.open");
    expect(api.openFile).not.toHaveBeenCalled();
    await executeAction("notebook.open", "/fixture/script.py");
    expect(api.openFile).not.toHaveBeenCalled();
    expect(api.notify).toHaveBeenCalledWith(expect.objectContaining({ level: "error", title: "Cannot open notebook" }));
  });
  it("does not open a picked file after switching projects", async () => {
    let finish!: (path: string) => void;
    api.picker.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const pending = executeAction("notebook.open");
    useProject.setState({ project: { root: "/other", name: "Other", trusted: true, isGit: false, settings: {} } });
    finish("/fixture/analysis.ipynb");
    await pending;
    expect(api.openFile).not.toHaveBeenCalled();
  });
  it("discards stale file discovery after a project transition", async () => {
    let finish!: (value: ReturnType<typeof ok>) => void;
    api.files
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValue(ok([{ ...file("new.ipynb"), path: "/other/new.ipynb" }]));
    render(<NotebookWorkspace />);
    act(() =>
      useProject.setState({ project: { root: "/other", name: "Other", trusted: true, isGit: false, settings: {} } }),
    );
    await screen.findByRole("button", { name: "new.ipynb" });
    await act(async () => finish(ok([file("old.ipynb")])));
    expect(screen.queryByRole("button", { name: "old.ipynb" })).toBeNull();
  });
  it("shows discovery failures and retries without opening a document", async () => {
    api.files.mockRejectedValueOnce(new Error("Fixture index unavailable"));
    render(<NotebookWorkspace />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Fixture index unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Refresh Notebooks" }));
    await screen.findByRole("button", { name: "analysis.ipynb" });
    expect(api.openFile).not.toHaveBeenCalled();
  });
  it("does not open a picker result after a remote transition returns to the original session", async () => {
    const remote = {
      target: { kind: "ssh" as const, config: "a" },
      root: "/fixture",
      host: "a",
      os: "linux",
      commands: [],
    };
    useRemote.setState({ session: remote });
    let finish!: (path: string) => void;
    api.picker.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const pending = executeAction("notebook.open");
    useRemote.setState({ session: { ...remote, host: "b", target: { kind: "ssh", config: "b" } } });
    useRemote.setState({ session: remote });
    finish("/fixture/analysis.ipynb");
    await pending;
    expect(api.openFile).not.toHaveBeenCalled();
  });
  it("retires indexed results when the execution host changes at the same project path", async () => {
    const remote = {
      target: { kind: "ssh" as const, config: "a" },
      root: "/fixture",
      host: "a",
      os: "linux",
      commands: [],
    };
    useRemote.setState({ session: remote });
    let finish!: (value: ReturnType<typeof ok>) => void;
    api.files
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValue(ok([file("host-b.ipynb")]));
    render(<NotebookWorkspace />);
    act(() => useRemote.setState({ session: { ...remote, host: "b", target: { kind: "ssh", config: "b" } } }));
    await screen.findByRole("button", { name: "host-b.ipynb" });
    await act(async () => finish(ok([file("host-a.ipynb")])));
    expect(screen.queryByRole("button", { name: "host-a.ipynb" })).toBeNull();
  });
  it("retires a pending picker as soon as a project transition begins", async () => {
    let finish!: (path: string) => void;
    api.picker.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const pending = executeAction("notebook.open");
    useProject.setState({ opening: true });
    useProject.setState({ opening: false });
    finish("/fixture/analysis.ipynb");
    await pending;
    expect(api.openFile).not.toHaveBeenCalled();
  });
  it("does no discovery without a project", () => {
    useProject.setState({ project: null });
    render(<NotebookWorkspace />);
    expect(screen.getByText("Open a project to use notebooks")).toBeVisible();
    expect(api.files).not.toHaveBeenCalled();
  });
  it("ignores unrelated file-system churn and only refreshes when notebooks or directories change", async () => {
    vi.useFakeTimers();
    try {
      render(<NotebookWorkspace />);
      await act(async () => {
        await Promise.resolve();
      });
      expect(api.files).toHaveBeenCalledTimes(1);

      act(() => {
        emitLocalIdeEvent({
          type: "fsChanged",
          created: ["/fixture/src/app.ts"],
          modified: [],
          removed: ["/fixture/src/old.css"],
          ignoreRules: [],
        });
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(400);
      });
      expect(api.files).toHaveBeenCalledTimes(1);

      act(() => {
        emitLocalIdeEvent({
          type: "fsChanged",
          created: ["/fixture/new.ipynb"],
          modified: [],
          removed: [],
          ignoreRules: [],
        });
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      expect(api.files).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
