import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { DocumentInfo } from "@/bindings";
import { executeActionOrThrow, registerAction } from "@/platform/actions";
import { clearContext, setContext } from "@/platform/context";
import { commands } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { provideEditorService, type EditorService } from "@/workbench/contributions";
import { createMemoryPluginsBackend, setPluginsBackend } from "@/features/plugins/backend";
import { handleRuntimeEvent } from "@/features/plugins/runtimeUi";
import { usePlugins } from "@/features/plugins/store";
import { activate } from "../index";
import { NewFileDialogHost } from "../files/NewFileDialog";
import type { FileTemplate } from "../files/model";

const path = "/project/drawings/Design.atelier.json";
const body = '{"format":"atelier","documentId":"native-command-document","scene":{"elements":[]}}';
const template: FileTemplate = {
  id: "plugin.coldwave.atelier.drawing",
  name: "Atelier Drawing",
  icon: "edit",
  extension: "atelier.json",
  nameStyle: "asis",
  reformat: false,
  kinds: [
    { id: "other", label: "Other", body: "wrong kind", extension: "txt" },
    { id: "drawing", label: "Drawing", body },
  ],
};
const input = { directory: "/project/drawings", name: "Design", kindId: "drawing", template };
const answerCommand = vi.fn().mockResolvedValue(undefined);
const openFile = vi.fn().mockResolvedValue(undefined);
let deactivate: () => void;

beforeEach(() => {
  answerCommand.mockClear();
  openFile.mockClear();
  useProject.setState({
    project: { root: "/project", name: "project" } as never,
    opening: false,
    openingPath: null,
    lightEdit: false,
  });
  useRemote.setState({ session: null });
  setContext("projectOpen", true);
  usePlugins.setState({ ui: [] });
  setPluginsBackend({ ...createMemoryPluginsBackend(), answerCommand });
  provideEditorService({
    openFile,
    openInput: vi.fn().mockResolvedValue(undefined),
    activePath: () => null,
    activeCursor: () => null,
    activeInput: () => ({ kind: "pluginEditor", key: path, path }),
    saveAll: vi.fn().mockResolvedValue(undefined),
  } satisfies EditorService);
  deactivate = activate();
  render(<NewFileDialogHost />);
});

afterEach(() => {
  fireEvent.keyDown(document, { key: "Escape" });
  cleanup();
  deactivate();
  setPluginsBackend(null);
  useProject.setState({ project: null });
  clearContext("projectOpen");
  vi.restoreAllMocks();
});

async function hostCommand(arg: string | null, id = "templates.newFromTemplate") {
  act(() => {
    expect(
      handleRuntimeEvent({ type: "executeCommand", requestId: "create", id, arg, chain: ["coldwave.atelier"] }),
    ).toBe(true);
  });
  await waitFor(() => expect(answerCommand).toHaveBeenCalledWith("create", { kind: "value", value: null }));
}

function expectDrawing() {
  expect(screen.getByRole("dialog", { name: "New Atelier Drawing" })).toBeInTheDocument();
  expect(screen.queryByRole("dialog", { name: "New file from template" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("Name")).toHaveValue("Design");
  expect(screen.getByLabelText("Name")).toHaveAttribute("placeholder", "Name (.atelier.json)");
  expect(screen.getByRole("option", { name: "Drawing" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByText("drawings/Design.atelier.json")).toBeInTheDocument();
}

describe("file template command arguments", () => {
  it("preserves a plugin JSON command through the real action, dialog and file initializer", async () => {
    const snapshot: DocumentInfo = {
      id: 51,
      path,
      text: "",
      version: 3,
      language: "json",
      encoding: "utf-8",
      hasBom: false,
      lineEnding: "lf",
      readOnly: false,
      dirty: false,
      canReloadEncoding: true,
    };
    const create = vi.spyOn(commands, "fsCreateFile").mockResolvedValue({ status: "ok", data: null });
    const open = vi.spyOn(commands, "docOpen").mockResolvedValue({ status: "ok", data: snapshot });
    const apply = vi.spyOn(commands, "applyWorkspaceEdit").mockResolvedValue({ status: "ok", data: null });
    const close = vi.spyOn(commands, "docClose").mockResolvedValue({ status: "ok", data: null });

    await hostCommand(JSON.stringify(input));
    expectDrawing();
    fireEvent.keyDown(screen.getByLabelText("Name"), { key: "Enter" });
    await waitFor(() => expect(openFile).toHaveBeenCalledWith(path, { focus: true }));
    expect(create).toHaveBeenCalledExactlyOnceWith(path);
    expect(open).toHaveBeenCalledExactlyOnceWith(path);
    expect(apply).toHaveBeenCalledExactlyOnceWith({
      files: [
        {
          kind: "edit",
          path,
          version: 3,
          edits: [{ range: { start: { line: 0, col: 0 }, end: { line: 0, col: 0 } }, new_text: body }],
        },
      ],
    });
    expect(close).toHaveBeenCalledExactlyOnceWith(51);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("preserves object arguments from another frontend feature", async () => {
    await act(() => executeActionOrThrow("templates.newFromTemplate", input));
    expectDrawing();
  });

  it.each([undefined, null])("keeps the generic chooser for absent arguments (%s)", async (arg) => {
    await act(() => executeActionOrThrow("templates.newFromTemplate", arg));
    expect(screen.getByRole("dialog", { name: "New file from template" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });

  it("leaves JSON-looking strings opaque for unrelated host actions", async () => {
    const run = vi.fn();
    const off = registerAction({ id: "test.opaque-template-command", title: "Test", run });
    try {
      const arg = JSON.stringify({ text: "keep as string" });
      await hostCommand(arg, "test.opaque-template-command");
      expect(run).toHaveBeenCalledWith(expect.objectContaining({ arg }));
    } finally {
      off();
    }
  });

  it.each([
    ["malformed JSON", "{"],
    ["JSON array", "[]"],
    ["JSON scalar", "42"],
    ["JSON string", '"plain string"'],
    ["object array", []],
    ["directory", { ...input, directory: 42 }],
    ["templateId", { templateId: false }],
    ["extension", { extension: [] }],
    ["name", { ...input, name: {} }],
    ["kindId", { ...input, kindId: 7 }],
    ["empty kinds", { ...input, template: { ...template, kinds: [] } }],
    ["missing kind body", { ...input, template: { ...template, kinds: [{ id: "drawing", label: "Drawing" }] } }],
    ["invalid name style", { ...input, template: { ...template, nameStyle: "unknown" } }],
    ["invalid variable", { ...input, template: { ...template, variables: [{ name: "VALUE", prompt: 42 }] } }],
  ])("rejects invalid %s without opening a dialog", async (_name, arg) => {
    await act(async () => {
      await expect(executeActionOrThrow("templates.newFromTemplate", arg)).rejects.toThrow(
        "Invalid file template arguments.",
      );
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(openFile).not.toHaveBeenCalled();
  });

  it("does not turn malformed plugin JSON into the generic chooser", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await hostCommand("{");
    expect(error).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
