import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NotebookSnapshot } from "@/bindings";
import type { NotebookSession as Session } from "@/features/notebook/session";
import { NotebookSession, notebookBackend } from "@/features/notebook/session";
import { NotebookEditor } from "@/features/notebook/NotebookEditor";

vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  Channel: class {
    onmessage = (_event: unknown) => {};
  },
}));
const fixture = vi.hoisted(() => ({ desktop: true, session: null as Session | null }));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  isTauri: () => fixture.desktop,
  onIdeEvent: () => () => {},
}));
vi.mock("@/features/notebook/session", async (original) => ({
  ...(await original<typeof import("@/features/notebook/session")>()),
  notebookSession: () => fixture.session!,
}));
const input = { kind: "notebook", key: "notebook:/fixture/broken.ipynb", path: "/fixture/broken.ipynb" };
const desktopMessage = "Notebook editing and execution require the desktop app.";
const snapshot: NotebookSnapshot = {
  id: "notebook-fixture",
  path: input.path,
  version: 1,
  dirty: false,
  canUndo: false,
  canRedo: false,
  nbformat: 4,
  nbformatMinor: 5,
  metadata: {},
  cells: [],
};
function createSession(open: typeof notebookBackend.open, overrides: Partial<typeof notebookBackend> = {}) {
  fixture.session = new NotebookSession(
    input.path,
    {
      ...notebookBackend,
      open,
      cellDocs: async () => [],
      environments: async () => [[], null],
      close: async () => null,
      ...overrides,
    },
    fixture.desktop,
  );
}
beforeEach(() => {
  fixture.desktop = true;
  localStorage.clear();
});
afterEach(async () => {
  await fixture.session?.close();
  fixture.session = null;
});

describe("notebook unavailable guidance", () => {
  it("keeps a native file error and a working Retry without misdiagnosing browser mode", async () => {
    const open = vi.fn().mockRejectedValueOnce(new Error("Invalid notebook JSON")).mockResolvedValue(snapshot);
    createSession(open);
    render(<NotebookEditor input={input} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid notebook JSON");
    expect(screen.getByText("Notebook unavailable")).toBeVisible();
    expect(screen.queryByText(desktopMessage)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("This notebook has no cells");
    expect(open).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("retains desktop-required guidance in browser mode without invoking the native backend", async () => {
    fixture.desktop = false;
    const open = vi.fn();
    createSession(open);
    render(<NotebookEditor input={input} />);
    await screen.findByRole("alert");
    expect(screen.getByText("Notebook unavailable")).toBeVisible();
    expect(screen.getAllByText(desktopMessage).length).toBeGreaterThan(0);
    expect(open).not.toHaveBeenCalled();
  });
  it("keeps a second native failure actionable after Retry", async () => {
    const open = vi.fn().mockRejectedValue(new Error("Notebook file was removed"));
    createSession(open);
    render(<NotebookEditor input={input} />);
    await screen.findByRole("alert");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    });
    await waitFor(() => expect(open).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("alert")).toHaveTextContent("Notebook file was removed");
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
    expect(screen.queryByText(desktopMessage)).toBeNull();
  });
});

const codeNotebook: NotebookSnapshot = {
  ...snapshot,
  cells: [
    {
      id: "cell-a",
      cellType: "code",
      source: 'print("Hello")',
      outputs: [],
      executionCount: null,
      metadata: {},
      attachments: {},
    },
  ],
};
const pythonPath = "/project/other environment/bin/python";
const missingKernel =
  "kernel exited (exit status: 1); /old/python: No module named ipykernel_launcher\n; selected Python: /old/python. Ensure ipykernel is installed in this exact environment; no fallback interpreter was used";

describe("ordinary interpreter recovery", () => {
  it("chooses an undiscovered path with spaces and runs only on explicit Run Cell", async () => {
    const execute = vi.fn().mockRejectedValueOnce(new Error(missingKernel)).mockResolvedValue(codeNotebook);
    createSession(async () => codeNotebook, { execute, get: async () => codeNotebook });
    render(<NotebookEditor input={input} />);
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Run Cell" })[0]!).toBeEnabled());
    fireEvent.click(screen.getAllByRole("button", { name: "Run Cell" })[0]!);
    expect(await screen.findByRole("alert")).toHaveTextContent("Python could not start because ipykernel is missing.");
    const details = screen.getByText("Kernel error details").closest("details")!;
    expect(details).not.toHaveAttribute("open");
    expect(details).toHaveTextContent(missingKernel.replace(/\s+/g, " "));
    fireEvent.click(screen.getByRole("alert").querySelector("button")!);
    const field = screen.getByRole("textbox", { name: "Python executable path" });
    fireEvent.change(field, { target: { value: pythonPath } });
    fireEvent.click(screen.getByRole("button", { name: "Use interpreter" }));
    expect(fixture.session!.getState().python).toBe(pythonPath);
    expect(localStorage.getItem("openidea.notebook.python:" + input.path)).toBe(pythonPath);
    expect(screen.getByRole("button", { name: "Notebook Python interpreter" })).toHaveTextContent(pythonPath);
    expect(execute).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getAllByRole("button", { name: "Run Cell" })[0]!);
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
    expect(execute.mock.calls[1]?.[2]).toBe(pythonPath);
    await waitFor(() => expect(fixture.session!.getState().running).toBe(false));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fixture.session!.cells()[0]?.source).toBe(codeNotebook.cells[0]!.source);
  });

  it("cancels an entered path without changing the saved explicit choice", async () => {
    localStorage.setItem("openidea.notebook.python:" + input.path, pythonPath);
    createSession(async () => codeNotebook);
    render(<NotebookEditor input={input} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Choose Python interpreter…" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Choose Python interpreter…" }));
    const field = screen.getByRole("textbox", { name: "Python executable path" });
    expect(field).toHaveValue(pythonPath);
    fireEvent.change(field, { target: { value: "  " } });
    expect(screen.getByRole("button", { name: "Use interpreter" })).toBeDisabled();
    fireEvent.change(field, { target: { value: "/server/env/bin/python" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(fixture.session!.getState().python).toBe(pythonPath);
    expect(localStorage.getItem("openidea.notebook.python:" + input.path)).toBe(pythonPath);
  });

  it("blocks selection if execution or close starts while the path dialog is open", async () => {
    let finish!: (value: NotebookSnapshot) => void;
    const execution = new Promise<NotebookSnapshot>((resolve) => {
      finish = resolve;
    });
    createSession(async () => codeNotebook, { execute: () => execution, get: async () => codeNotebook });
    render(<NotebookEditor input={input} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Choose Python interpreter…" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Choose Python interpreter…" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Python executable path" }), {
      target: { value: pythonPath },
    });
    let running!: Promise<void>;
    act(() => {
      running = fixture.session!.execute();
    });
    expect(screen.getByRole("button", { name: "Use interpreter" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Use interpreter" }));
    expect(fixture.session!.getState().python).toBeNull();
    await act(async () => {
      finish(codeNotebook);
      await running;
    });
    await act(async () => {
      await fixture.session!.prepareClose();
    });
    expect(screen.getByRole("button", { name: "Use interpreter" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Choose Python interpreter…" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  });

  it("retains a saved undiscovered choice through discovery failure and refresh", async () => {
    localStorage.setItem("openidea.notebook.python:" + input.path, pythonPath);
    const environments = vi
      .fn()
      .mockRejectedValueOnce(new Error("Environment discovery failed"))
      .mockResolvedValue([[], "/other/default/python"]);
    createSession(async () => codeNotebook, { environments });
    render(<NotebookEditor input={input} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Environment discovery failed");
    expect(screen.getByRole("button", { name: "Notebook Python interpreter" })).toHaveTextContent(pythonPath);
    fireEvent.click(screen.getByRole("button", { name: "Refresh Python interpreters" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(fixture.session!.getState().python).toBe(pythonPath);
    expect(environments).toHaveBeenCalledTimes(2);
  });
});
