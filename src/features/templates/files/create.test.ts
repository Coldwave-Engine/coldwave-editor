import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { DocumentInfo, WorkspaceEdit } from "@/bindings";
import { createFromTemplate } from "@/features/templates/files/create";
import type { FileTemplate } from "@/features/templates/files/model";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  open: vi.fn(),
  close: vi.fn(),
  apply: vi.fn(),
  notify: vi.fn(),
  action: vi.fn(),
  handles: vi.fn(),
  openFile: vi.fn(),
  activeInput: vi.fn(),
  reformat: vi.fn(),
}));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  isTauri: () => true,
  call: (result: unknown) => result,
  commands: {
    fsCreateFile: mocks.create,
    docOpen: mocks.open,
    docClose: mocks.close,
    applyWorkspaceEdit: mocks.apply,
  },
}));
vi.mock("@/platform/fileOps", () => ({ notifyFileOperation: mocks.notify }));
vi.mock("@/platform/actions", () => ({ executeAction: mocks.action }));
vi.mock("@/editor/api", () => ({ activeEditor: () => null, editorsFor: mocks.handles }));
vi.mock("@/features/templates/files/store", () => ({ templateIncludes: () => () => undefined }));
vi.mock("@/workbench/contributions", () => ({
  editorService: () => ({ openFile: mocks.openFile, activeInput: mocks.activeInput, reformat: mocks.reformat }),
  maybeEditorService: () => null,
  resolveFileEditor: async () => null,
}));

const path = "/p/Drawing.atelier.json";
const body = '{"format":"atelier","schemaVersion":1}';
const template: FileTemplate = {
  id: "drawing",
  name: "Drawing",
  icon: "file",
  extension: "atelier.json",
  nameStyle: "asis",
  reformat: false,
  kinds: [{ id: "drawing", label: "Drawing", body }],
};
const snapshot = (patch: Partial<DocumentInfo> = {}): DocumentInfo => ({
  id: 41,
  path,
  text: "",
  version: 7,
  language: "json",
  encoding: "utf-16le",
  hasBom: true,
  lineEnding: "crLf",
  readOnly: false,
  dirty: false,
  canReloadEncoding: true,
  ...patch,
});
let disk = "";
let refs = 0;
let view: EditorView | null = null;
const create = (done?: () => void) => createFromTemplate(template, template.kinds[0]!, "/p", "Drawing", done);

beforeEach(() => {
  vi.resetAllMocks();
  disk = "";
  refs = 0;
  useProject.setState({
    project: { root: "/p", name: "p" } as never,
    opening: false,
    openingPath: null,
    lightEdit: false,
  });
  useRemote.setState({ session: null });
  mocks.create.mockImplementation(async () => {
    disk = "";
  });
  mocks.open.mockImplementation(async () => {
    refs++;
    return snapshot();
  });
  mocks.close.mockImplementation(async (doc) => {
    expect(doc).toBe(41);
    refs--;
  });
  mocks.apply.mockImplementation(async (edit: WorkspaceEdit) => {
    expect(refs).toBeGreaterThan(0);
    expect(edit.files).toEqual([
      {
        kind: "edit",
        path,
        version: 7,
        edits: [{ range: { start: { line: 0, col: 0 }, end: { line: 0, col: 0 } }, new_text: body }],
      },
    ]);
    disk = body;
  });
  mocks.openFile.mockImplementation(async () => {
    expect(disk).toBe(body);
  });
  mocks.activeInput.mockReturnValue({ kind: "pluginEditor", key: path, path });
  mocks.handles.mockReturnValue([]);
});
afterEach(() => {
  view?.destroy();
  view = null;
  useProject.setState({ project: null, opening: false, openingPath: null, lightEdit: false });
  useRemote.setState({ session: null });
});

describe("template initialization before opening", () => {
  it("still opens after onCreated closes the dialog", async () => {
    let cancelled = false;
    await createFromTemplate(
      template,
      template.kinds[0]!,
      "/p",
      "Drawing",
      () => {
        cancelled = true;
      },
      undefined,
      () => cancelled,
    );
    expect(mocks.openFile).toHaveBeenCalledExactlyOnceWith(path, { focus: true });
  });

  it("finishes initialization but does not open after cancellation during the write", async () => {
    let cancelled = false;
    mocks.apply.mockImplementation(async () => {
      disk = body;
      cancelled = true;
    });
    const done = vi.fn();
    await createFromTemplate(template, template.kinds[0]!, "/p", "Drawing", done, undefined, () => cancelled);
    expect(disk).toBe(body);
    expect(refs).toBe(0);
    expect(done).not.toHaveBeenCalled();
    expect(mocks.openFile).not.toHaveBeenCalled();
  });

  it("stops before creating when the project changes during package inference", async () => {
    const pending = create();
    useProject.setState({ project: { root: "/other", name: "other" } as never });
    await pending;
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("does not open a native document after a route change during file creation", async () => {
    mocks.create.mockImplementation(async () => {
      useProject.setState({ opening: true });
    });
    await create();
    expect(mocks.open).not.toHaveBeenCalled();
    expect(mocks.apply).not.toHaveBeenCalled();
    expect(mocks.openFile).not.toHaveBeenCalled();
  });

  it.each(["project", "remote", "opening", "lightEdit"])(
    "does not edit or close on a changed %s route",
    async (kind) => {
      mocks.open.mockImplementation(async () => {
        refs++;
        if (kind === "project") useProject.setState({ project: { root: "/p", name: "reopened" } as never });
        if (kind === "remote") useRemote.setState({ session: { root: "/p", host: "other" } as never });
        if (kind === "opening") useProject.setState({ opening: true });
        if (kind === "lightEdit") useProject.setState({ lightEdit: true });
        return snapshot();
      });
      await create();
      expect(mocks.apply).not.toHaveBeenCalled();
      expect(mocks.close).not.toHaveBeenCalled();
      expect(mocks.openFile).not.toHaveBeenCalled();
      expect(mocks.notify).not.toHaveBeenCalled();
    },
  );

  it("keeps a project round trip invalid even when the original object returns", async () => {
    const original = useProject.getState().project;
    mocks.open.mockImplementation(async () => {
      refs++;
      useProject.setState({ project: null });
      useProject.setState({ project: original });
      return snapshot();
    });
    await create();
    expect(mocks.apply).not.toHaveBeenCalled();
    expect(mocks.close).not.toHaveBeenCalled();
  });

  it("keeps an attempted project opening invalid even if it returns to the same project", async () => {
    mocks.open.mockImplementation(async () => {
      refs++;
      useProject.setState({ opening: true });
      useProject.setState({ opening: false });
      return snapshot();
    });
    await create();
    expect(mocks.apply).not.toHaveBeenCalled();
    expect(mocks.close).not.toHaveBeenCalled();
  });

  it("keeps a remote round trip invalid even after routing returns locally", async () => {
    mocks.open.mockImplementation(async () => {
      refs++;
      useRemote.setState({ session: { root: "/p", host: "other" } as never });
      useRemote.setState({ session: null });
      return snapshot();
    });
    await create();
    expect(mocks.apply).not.toHaveBeenCalled();
    expect(mocks.close).not.toHaveBeenCalled();
  });

  it("does not close on a new remote host after an in-flight initialization", async () => {
    mocks.apply.mockImplementation(async () => {
      disk = body;
      useRemote.setState({ session: { root: "/p", host: "other" } as never });
    });
    await create();
    expect(mocks.close).not.toHaveBeenCalled();
    expect(mocks.openFile).not.toHaveBeenCalled();
  });

  it("does not open in another project after the creation callback", async () => {
    await create(() => {
      useProject.setState({ project: null });
    });
    expect(mocks.close).toHaveBeenCalledExactlyOnceWith(41);
    expect(mocks.openFile).not.toHaveBeenCalled();
  });

  it("opens a valid custom document after its versioned initialization, without a text handle", async () => {
    const done = vi.fn();
    await expect(create(done)).resolves.toBe(path);
    expect(mocks.create).toHaveBeenCalledWith(path);
    expect(mocks.close).toHaveBeenCalledExactlyOnceWith(41);
    expect(refs).toBe(0);
    expect(mocks.handles).not.toHaveBeenCalled();
    expect(mocks.notify).toHaveBeenCalledWith({ kind: "created", paths: [path] });
    expect(done).toHaveBeenCalledOnce();
    expect(mocks.apply.mock.invocationCallOrder[0]).toBeLessThan(mocks.close.mock.invocationCallOrder[0]!);
    expect(mocks.close.mock.invocationCallOrder[0]).toBeLessThan(mocks.openFile.mock.invocationCallOrder[0]!);
  });

  it("waits for initialization before opening or notifying", async () => {
    let finish!: () => void;
    mocks.apply.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = () => {
            disk = body;
            resolve();
          };
        }),
    );
    const done = vi.fn();
    const pending = create(done);
    await vi.waitFor(() => expect(mocks.apply).toHaveBeenCalledOnce());
    expect(mocks.openFile).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
    expect(refs).toBe(1);
    finish();
    await pending;
    expect(refs).toBe(0);
  });

  it("preserves an existing reference to the same document", async () => {
    refs = 1;
    await create();
    expect(refs).toBe(1);
    expect(mocks.close).toHaveBeenCalledExactlyOnceWith(41);
  });

  it.each([{ text: "external" }, { dirty: true }, { readOnly: true }])(
    "rejects a raced snapshot %o without editing or opening",
    async (patch) => {
      mocks.open.mockImplementation(async () => {
        refs++;
        return snapshot(patch);
      });
      await expect(create()).rejects.toThrow();
      expect(mocks.apply).not.toHaveBeenCalled();
      expect(mocks.openFile).not.toHaveBeenCalled();
      expect(mocks.notify).not.toHaveBeenCalled();
      expect(refs).toBe(0);
    },
  );

  it("closes its reference after a version rejection without opening", async () => {
    mocks.apply.mockRejectedValue(new Error("outOfSync"));
    await expect(create()).rejects.toThrow("outOfSync");
    expect(mocks.close).toHaveBeenCalledExactlyOnceWith(41);
    expect(mocks.openFile).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("leaves an existing destination untouched on create collision", async () => {
    disk = "existing bytes";
    mocks.create.mockRejectedValue(new Error("already exists"));
    await expect(create()).rejects.toThrow("already exists");
    expect(disk).toBe("existing bytes");
    expect(mocks.open).not.toHaveBeenCalled();
    expect(mocks.apply).not.toHaveBeenCalled();
    expect(mocks.close).not.toHaveBeenCalled();
    expect(mocks.openFile).not.toHaveBeenCalled();
  });

  it("does not close a reference when opening it fails", async () => {
    mocks.open.mockRejectedValue(new Error("read failed"));
    await expect(create()).rejects.toThrow("read failed");
    expect(mocks.close).not.toHaveBeenCalled();
    expect(mocks.openFile).not.toHaveBeenCalled();
  });

  it("retains empty-template creation through the charset-aware command", async () => {
    const empty = { ...template, kinds: [{ ...template.kinds[0]!, body: "" }] };
    mocks.openFile.mockImplementation(async () => {
      expect(disk).toBe("");
    });
    await createFromTemplate(empty, empty.kinds[0]!, "/p", "Drawing");
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(path);
    expect(mocks.open).not.toHaveBeenCalled();
    expect(mocks.apply).not.toHaveBeenCalled();
    expect(mocks.close).not.toHaveBeenCalled();
  });

  it("does not save on a new route after asynchronous reformatting", async () => {
    const code = { ...template, reformat: true, kinds: [{ ...template.kinds[0]!, body: "ab$END$cd" }] };
    mocks.apply.mockImplementation(async () => {
      disk = "abcd";
    });
    mocks.openFile.mockImplementation(async () => {
      view = new EditorView({ state: EditorState.create({ doc: disk }), parent: document.body });
      mocks.handles.mockReturnValue([{ view, ctx: { path, doc: 41 } }]);
    });
    mocks.activeInput.mockReturnValue({ kind: "file", key: path, path });
    mocks.reformat.mockImplementation(async () => {
      view!.dispatch({ changes: { from: 0, insert: " " } });
      useProject.setState({ project: null });
      return true;
    });
    await createFromTemplate(code, code.kinds[0]!, "/p", "Drawing");
    expect(mocks.reformat).toHaveBeenCalledOnce();
    expect(mocks.action).not.toHaveBeenCalled();
  });

  it("places the text caret and reformats without inserting the template twice", async () => {
    const code = { ...template, reformat: true, kinds: [{ ...template.kinds[0]!, body: "ab$END$cd" }] };
    mocks.apply.mockImplementation(async () => {
      disk = "abcd";
    });
    mocks.openFile.mockImplementation(async () => {
      view = new EditorView({ state: EditorState.create({ doc: disk }), parent: document.body });
      mocks.handles.mockReturnValue([{ view, ctx: { path, doc: 41 } }]);
    });
    mocks.activeInput.mockReturnValue({ kind: "file", key: path, path });
    mocks.reformat.mockImplementation(async () => {
      expect(view!.state.selection.main.head).toBe(2);
      view!.dispatch({ changes: { from: 0, insert: " " } });
      return true;
    });
    await createFromTemplate(code, code.kinds[0]!, "/p", "Drawing");
    expect(view!.state.doc.toString()).toBe(" abcd");
    expect(view!.state.selection.main.head).toBe(3);
    expect(mocks.reformat).toHaveBeenCalledExactlyOnceWith(path);
    expect(mocks.action).toHaveBeenCalledExactlyOnceWith("file.save");
  });
});
