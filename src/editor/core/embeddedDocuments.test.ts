import { afterEach, expect, it, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { loadDocumentModel } from "./model/engine";
import { attachDocument, codePreviewExtensions } from "@/editor/api";
import { useProject } from "@/platform/project";
import { _resetLanguages } from "./cm/languages";
import { ipcBackend, type MemoryBackend } from "./backend";
import { activateEmbeddedDocuments } from "./embeddedDocuments";

vi.mock("./backend", async (original) => {
  const module = await original<typeof import("./backend")>();
  return { ...module, ipcBackend: module.createMemoryBackend({ "/p/a.txt": "original\n", "/p/b.txt": "other\n" }) };
});

vi.mock("./model/engine", async (original) => {
  const actual = await original<typeof import("./model/engine")>();
  return { ...actual, loadDocumentModel: vi.fn(actual.loadDocumentModel) };
});

afterEach(() => useProject.setState({ settings: null }));

it("retains local changes when another comparison row is selected and saves before releasing document references", async () => {
  _resetLanguages();
  useProject.setState({ settings: { files: { autoSave: false } } as never });
  const documents = activateEmbeddedDocuments();
  const backend = ipcBackend as MemoryBackend;
  const first = await attachDocument("/p/a.txt");
  const view = new EditorView({ doc: first.text(), extensions: [first.extension] });
  try {
    view.dispatch({ changes: { from: 0, insert: "changed " } });
    view.destroy();
    first.release();
    const second = await attachDocument("/p/b.txt");
    const otherView = new EditorView({ doc: second.text(), extensions: [second.extension] });
    otherView.dispatch({ changes: { from: 0, insert: "pending " } });
    otherView.destroy();
    second.release();
    expect(documents.dirty()).toBe(true);
    expect(backend.files.get("/p/a.txt")).toBe("original\n");
    expect(backend.docs.size).toBe(2);
    await documents.savePaths(["/p/a.txt"]);
    expect(backend.files.get("/p/a.txt")).toBe("changed original\n");
    expect(backend.files.get("/p/b.txt")).toBe("other\n");
    expect(documents.dirty()).toBe(true);
    await documents.save();
    expect(backend.files.get("/p/b.txt")).toBe("pending other\n");
    expect(documents.dirty()).toBe(false);
  } finally {
    await documents.dispose();
  }
  expect(backend.docs.size).toBe(0);
});

it("releases a backend reference whose model import completes after comparison disposal", async () => {
  let finish!: () => void;
  const delayed = new Promise<void>((resolve) => {
    finish = resolve;
  });
  vi.mocked(loadDocumentModel).mockImplementationOnce(async () => {
    await delayed;
    return import("./model/docModel");
  });
  const backend = ipcBackend as MemoryBackend;
  backend.files.set("/p/late.txt", "late");
  const documents = activateEmbeddedDocuments();
  const pending = attachDocument("/p/late.txt");
  const outcome = pending.catch((error: unknown) => error);
  await vi.waitFor(() => expect([...backend.docs.values()].some((doc) => doc.path === "/p/late.txt")).toBe(true));
  await documents.dispose();
  finish();
  expect(await outcome).toEqual(new Error("The project changed while opening the document"));
  await vi.waitFor(() => expect(backend.docs.size).toBe(0));
});

it("keeps comparison previews read-only even when a caller requests editable extensions", async () => {
  const documents = activateEmbeddedDocuments();
  try {
    const extensions = await codePreviewExtensions("/p/a.txt", true);
    expect(EditorState.create({ doc: "preview", extensions }).readOnly).toBe(true);
  } finally {
    await documents.dispose();
  }
});
