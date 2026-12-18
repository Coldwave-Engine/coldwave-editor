import { afterEach, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { _emitEditorEvent, type DocumentAttachment } from "@/editor/api";
import { createMemoryBackend } from "@/editor/core/backend";
import { _resetLanguages } from "@/editor/core/cm/languages";
import { attachDocument } from "@/editor/core/model/attachment";
import { DocumentManager, useDocMeta } from "@/editor/core/model/document";
import { emitLocalIdeEvent } from "@/platform/ipc";
import * as contributions from "@/workbench/contributions";
import { confirmLeave, dirtyCount, installCloseGuard, type CloseDeps } from "../closeGuard";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  // oxlint-disable-next-line no-await-in-loop -- cleanups run one at a time, in reverse order of registration
  for (const release of cleanup.splice(0).reverse()) await release();
  useDocMeta.setState({}, true);
  vi.restoreAllMocks();
});

async function setup() {
  _resetLanguages();
  const backend = createMemoryBackend({ "/p/discard.json": "{}", "/p/sibling.json": "{}" });
  const manager = new DocumentManager(
    backend,
    { settings: () => ({ files: { autoSave: true } }), notify: vi.fn() },
    queueMicrotask,
  );
  manager.start();
  const localDirty = new Set<number>();
  vi.spyOn(contributions, "maybeEditorService").mockReturnValue({
    dirtyDocumentIds: () => [
      ...[...manager.byId.values()].filter((model) => model.getMeta().dirty).map((model) => model.doc),
      ...localDirty,
    ],
  } as never);
  const deps: CloseDeps = {
    ask: vi.fn(async () => ({ button: "cancel", checked: false })),
    saveAll: vi.fn(async () => {}),
    disableConfirmExit: vi.fn(async () => {}),
    disableConfirmTerminate: vi.fn(async () => {}),
    runningProcesses: vi.fn(async () => []),
    onSaveFailed: vi.fn(),
  };
  const uninstall = installCloseGuard(deps);
  const dirtyIds = new Set<number>();
  const offDirty = backend.onDirty((event) => {
    dirtyIds.add(event.doc);
    emitLocalIdeEvent(event);
  });
  const releaseAttachments: Array<() => void> = [];
  cleanup.push(async () => {
    releaseAttachments.forEach((release) => release());
    await waitFor(() => expect(manager.byId.size).toBe(0));
    for (const doc of dirtyIds) emitLocalIdeEvent({ type: "docDirty", doc, dirty: false, version: 0 });
    offDirty();
    uninstall();
    manager.stop();
  });
  const attach = async (path: string) => {
    const attachment = await attachDocument(manager, path);
    const view = new EditorView({ doc: attachment.text(), extensions: [attachment.extension] });
    let released = false;
    const discard = () => {
      if (released) return;
      released = true;
      view.destroy();
      attachment.release({ autoSave: false });
    };
    releaseAttachments.push(discard);
    return { attachment, discard };
  };
  const edit = async (attachment: DocumentAttachment, text: string) => {
    attachment.edit({ from: 0, to: attachment.text().length, insert: text });
    await attachment.synced();
  };
  return { backend, manager, deps, localDirty, attach, edit };
}

it("does not ask to save a dirty document after its real discard release and close", async () => {
  const s = await setup();
  const a = await s.attach("/p/discard.json");
  await s.edit(a.attachment, '{"unsaved":"discard this"}');
  expect(dirtyCount()).toBe(1);
  a.discard();
  await waitFor(() => expect(s.manager.get("/p/discard.json")).toBeUndefined());
  expect(s.backend.files.get("/p/discard.json")).toBe("{}");
  expect(s.backend.docs.size).toBe(0);
  expect(dirtyCount()).toBe(0);
  await expect(confirmLeave(s.deps, "synthetic project")).resolves.toBe(true);
  expect(s.deps.ask).not.toHaveBeenCalled();
  expect(s.deps.saveAll).not.toHaveBeenCalled();
});

it("keeps warnings for surviving dirty documents and pending local edits", async () => {
  const s = await setup();
  const a = await s.attach("/p/discard.json");
  const b = await s.attach("/p/sibling.json");
  await s.edit(a.attachment, '{"discard":true}');
  await s.edit(b.attachment, '{"keep":true}');
  s.localDirty.add(9001);
  expect(dirtyCount()).toBe(3);
  a.discard();
  await waitFor(() => expect(s.manager.get("/p/discard.json")).toBeUndefined());
  expect(dirtyCount()).toBe(2);
  await expect(confirmLeave(s.deps, "synthetic project")).resolves.toBe(false);
  expect(s.deps.ask).toHaveBeenLastCalledWith(expect.objectContaining({ body: expect.stringContaining("2 files") }));
  expect(s.backend.files.get("/p/sibling.json")).toBe("{}");
  expect(b.attachment.dirty()).toBe(true);
  b.discard();
  await waitFor(() => expect(s.manager.byId.size).toBe(0));
  expect(dirtyCount()).toBe(1);
  await expect(confirmLeave(s.deps, "synthetic project")).resolves.toBe(false);
  s.localDirty.clear();
  expect(dirtyCount()).toBe(0);
});

it("keeps the dirty warning while the same document still has another attachment", async () => {
  const s = await setup();
  const a = await s.attach("/p/discard.json");
  const sibling = await s.attach("/p/discard.json");
  await s.edit(a.attachment, '{"shared":"keep this"}');
  a.discard();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(s.manager.get("/p/discard.json")?.inUse()).toBe(true);
  expect(dirtyCount()).toBe(1);
  await expect(confirmLeave(s.deps, "synthetic project")).resolves.toBe(false);
  expect(sibling.attachment.dirty()).toBe(true);
  sibling.discard();
  await waitFor(() => expect(s.manager.byId.size).toBe(0));
  expect(dirtyCount()).toBe(0);
  expect(s.backend.files.get("/p/discard.json")).toBe("{}");
});

it("unsubscribes close cleanup and accepts fresh dirty events after the same ID closes", () => {
  vi.spyOn(contributions, "maybeEditorService").mockReturnValue(undefined);
  const uninstall = installCloseGuard();
  let reinstall: (() => void) | undefined;
  const doc = 9991;
  try {
    emitLocalIdeEvent({ type: "docDirty", doc, dirty: true, version: 0 });
    _emitEditorEvent({ type: "docSaved", doc, path: "/p/listener.json" });
    _emitEditorEvent({ type: "docClosed", doc: doc + 1, path: "/p/unrelated.json" });
    expect(dirtyCount()).toBe(1);
    uninstall();
    _emitEditorEvent({ type: "docClosed", doc, path: "/p/listener.json" });
    expect(dirtyCount()).toBe(1);
    reinstall = installCloseGuard();
    _emitEditorEvent({ type: "docClosed", doc, path: "/p/listener.json" });
    expect(dirtyCount()).toBe(0);
    emitLocalIdeEvent({ type: "docDirty", doc, dirty: true, version: 0 });
    expect(dirtyCount()).toBe(1);
  } finally {
    if (!reinstall) reinstall = installCloseGuard();
    emitLocalIdeEvent({ type: "docDirty", doc, dirty: false, version: 0 });
    reinstall();
    uninstall();
  }
});
