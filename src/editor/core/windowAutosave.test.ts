import { afterEach, expect, it, vi } from "vitest";
import { registerDocumentSaveGuard } from "@/editor/api";
import { useProject } from "@/platform/project";
import { createMemoryBackend } from "./backend";
import { EditorController, useTabs } from "./controller";
import { useDocMeta } from "./model/document";
import { initialTabsState } from "./model/tabs";

let controller: EditorController | undefined;
const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0).reverse()) dispose();
  controller?.stop();
  controller = undefined;
  useProject.setState({ project: null, settings: null });
  useDocMeta.setState({}, true);
  useTabs.setState(initialTabsState(), true);
  vi.restoreAllMocks();
});

async function fixture(focused: boolean, autoSave = true) {
  useProject.setState({ project: null, settings: { files: { autoSave } } as never });
  const backend = createMemoryBackend({ "/p/focused.atelier.json": "saved" });
  let deactivate = () => {};
  const unlisten = vi.fn();
  controller = new EditorController({
    ...backend,
    onApplicationDeactivated: (handler) => {
      deactivate = handler;
      return unlisten;
    },
  });
  controller.start();
  await controller.openFile("/p/focused.atelier.json", { focus: false });
  const slot = controller.activeSlot!;
  const managerSave = vi.spyOn(controller.manager.backend, "save");
  const frame = document.createElement("iframe");
  document.body.append(frame);
  frame.focus();
  cleanup.push(() => frame.remove());
  vi.spyOn(document, "hasFocus").mockReturnValue(focused);
  let pending = "";
  const drain = vi.fn(async (write: () => Promise<void>) => {
    if (pending) {
      slot.dispatchLocal({ changes: { from: 0, to: slot.state.doc.length, insert: pending } });
      pending = "";
    }
    await write();
  });
  cleanup.push(registerDocumentSaveGuard({ doc: slot.model.doc, run: drain }));
  return {
    frame,
    slot,
    drain,
    managerSave,
    deactivate,
    unlisten,
    setPending: (text: string) => {
      pending = text;
    },
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

it("does not freeze a clean document when focus enters its embedded editor", async () => {
  const f = await fixture(true);
  expect(document.activeElement).toBe(f.frame);
  expect(useDocMeta.getState()[f.slot.model.path]?.dirty).toBe(false);
  window.dispatchEvent(new Event("blur"));
  await settle();
  expect(f.drain).not.toHaveBeenCalled();
  expect(f.managerSave).not.toHaveBeenCalled();
});

it("drains pending renderer edits on a real DOM window blur even with a clean model", async () => {
  const f = await fixture(false);
  f.setPending("pending renderer text");
  expect(useDocMeta.getState()[f.slot.model.path]?.dirty).toBe(false);
  window.dispatchEvent(new Event("blur"));
  await vi.waitFor(() => expect(f.managerSave).toHaveBeenCalledOnce());
  expect(f.drain).toHaveBeenCalledOnce();
  expect(f.slot.state.doc.toString()).toBe("pending renderer text\n");
});

it("drains pending renderer edits on native application deactivation despite iframe focus", async () => {
  const f = await fixture(true);
  f.setPending("pending native departure");
  f.deactivate();
  await vi.waitFor(() => expect(f.managerSave).toHaveBeenCalledOnce());
  expect(f.drain).toHaveBeenCalledOnce();
  expect(f.slot.state.doc.toString()).toBe("pending native departure\n");
});

it("keeps autosave disabled for either departure event", async () => {
  const f = await fixture(false, false);
  f.setPending("retained");
  window.dispatchEvent(new Event("blur"));
  f.deactivate();
  await settle();
  expect(f.drain).not.toHaveBeenCalled();
  expect(f.managerSave).not.toHaveBeenCalled();
});

it("removes the DOM and native handlers when the controller stops", async () => {
  const f = await fixture(false);
  controller!.stop();
  expect(f.unlisten).toHaveBeenCalledOnce();
  window.dispatchEvent(new Event("blur"));
  await settle();
  expect(f.drain).not.toHaveBeenCalled();
});
