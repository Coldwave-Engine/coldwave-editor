import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toBase64 } from "@/platform/base64";
import { setContext } from "@/platform/context";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { provideEditorService } from "@/workbench/contributions";
import { createMemoryPluginsBackend, setPluginsBackend } from "@/features/plugins/backend";
import { handleRuntimeEvent } from "@/features/plugins/runtimeUi";
import { activate } from "../index";
import { NewFileDialogHost } from "../files/NewFileDialog";
import { createFromTemplate } from "../files/create";
import type { FileTemplate } from "../files/model";

const mocks = vi.hoisted(() => ({ create: vi.fn(), bytes: vi.fn(), open: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  call: (result: unknown) => result,
  commands: {
    fsCreateFile: mocks.create,
    fsCreateFileBytes: mocks.bytes,
  },
}));

const drawing: FileTemplate = {
  id: "plugin.coldwave.atelier.drawing",
  name: "Atelier Drawing",
  icon: "edit",
  extension: "atelier.json",
  nameStyle: "asis",
  reformat: false,
  initializeBeforeOpen: true,
  kinds: [{ id: "drawing", label: "Drawing", body: '{"type":"atelier","elements":[]}' }],
};

let dispose: (() => void) | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.create.mockRejectedValue(new Error("An empty drawing must not be opened"));
  mocks.bytes.mockResolvedValue(null);
  mocks.open.mockResolvedValue(undefined);
  useProject.setState({
    project: { root: "/drawings", name: "drawings" } as never,
    opening: false,
    openingPath: null,
  });
  useRemote.setState({ session: null });
  setContext("projectOpen", true);
  provideEditorService({ openFile: mocks.open, activePath: () => null } as never);
});
afterEach(() => {
  fireEvent.click(screen.queryByRole("button", { name: "Cancel" }) ?? document.body);
  dispose?.();
  dispose = undefined;
  useProject.setState({ project: null });
  useRemote.setState({ session: null });
  setContext("projectOpen", false);
});

describe("drawing creation from a plugin command", () => {
  it("decodes SDK arguments, asks only for a name and opens the initialized drawing", async () => {
    const answerCommand = vi.fn().mockResolvedValue(true);
    setPluginsBackend({ ...createMemoryPluginsBackend(), answerCommand });
    dispose = activate();
    render(<NewFileDialogHost />);
    act(() => {
      handleRuntimeEvent({
        type: "executeCommand",
        requestId: "new-drawing",
        id: "templates.newFromTemplate",
        arg: JSON.stringify({ directory: "/drawings", template: drawing }),
        chain: ["coldwave.atelier"],
      });
    });
    expect(screen.getByRole("dialog", { name: "New Atelier Drawing" })).toBeInTheDocument();
    expect(screen.queryByRole("listbox", { name: "File templates" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Architecture" } });
    fireEvent.keyDown(screen.getByLabelText("Name"), { key: "Enter" });
    await waitFor(() =>
      expect(mocks.open).toHaveBeenCalledWith("/drawings/Architecture.atelier.json", { focus: true }),
    );
    expect(mocks.bytes).toHaveBeenCalledWith(
      "/drawings/Architecture.atelier.json",
      toBase64(new TextEncoder().encode(drawing.kinds[0]!.body)),
    );
    expect(mocks.create).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(answerCommand).toHaveBeenCalledWith("new-drawing", { kind: "value", value: null });
  });

  it("waits for complete file creation before opening the default editor and avoids a doubled extension", async () => {
    let complete!: () => void;
    mocks.bytes.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          complete = resolve;
        }),
    );
    const creating = createFromTemplate(drawing, drawing.kinds[0]!, "/drawings", "Architecture.atelier.json");
    void creating.catch(() => {});
    await waitFor(() => expect(mocks.bytes).toHaveBeenCalled());
    expect(mocks.open).not.toHaveBeenCalled();
    complete();
    await expect(creating).resolves.toBe("/drawings/Architecture.atelier.json");
    expect(mocks.open).toHaveBeenCalledWith("/drawings/Architecture.atelier.json", { focus: true });
  });

  it("does not open a canvas or close the prompt when the new file cannot be created", async () => {
    mocks.bytes.mockRejectedValueOnce(new Error("File already exists"));
    const done = vi.fn();
    await expect(createFromTemplate(drawing, drawing.kinds[0]!, "/drawings", "Existing", done)).rejects.toThrow(
      "File already exists",
    );
    expect(mocks.open).not.toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
  });

  it.each(["project", "remote"])("does not open a late drawing after its %s changes", async (scope) => {
    let complete!: () => void;
    mocks.bytes.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          complete = resolve;
        }),
    );
    const done = vi.fn();
    const creating = createFromTemplate(drawing, drawing.kinds[0]!, "/drawings", "Late", done);
    await waitFor(() => expect(mocks.bytes).toHaveBeenCalled());
    if (scope === "project") useProject.setState({ opening: true, openingPath: "/other" });
    else useRemote.setState({ session: { id: "replacement" } as never });
    complete();
    await creating;
    expect(mocks.open).not.toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
  });
});
