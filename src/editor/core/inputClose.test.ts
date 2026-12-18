import { afterEach, describe, expect, it, vi } from "vitest";
import { registerEditorKind } from "@/workbench/contributions";
import { EditorController, useTabs } from "./controller";
import { createMemoryBackend } from "./backend";
import { initialTabsState } from "./model/tabs";
let controller: EditorController | null = null;
afterEach(() => {
  controller?.stop();
  controller = null;
  useTabs.setState(initialTabsState(), true);
});
describe("custom editor close lifecycle", () => {
  it("moves a singleton across splits and explicit pane opens without closing its document", async () => {
    const close = vi.fn();
    const dispose = registerEditorKind({
      kind: "singleton-probe",
      title: () => "Probe",
      component: () => null,
      singleton: true,
      onClose: close,
    });
    controller = new EditorController(createMemoryBackend({ "/p/a.ts": "one" }));
    controller.start();
    const input = { kind: "singleton-probe", key: "single:1" };
    const copies = () =>
      Object.values(useTabs.getState().panes)
        .flatMap((p) => p.tabs)
        .filter((t) => t.input.key === input.key);
    try {
      await controller.openFile("/p/a.ts");
      await controller.openInput(input);
      const first = useTabs.getState().activePane;
      await controller.split(first, "row");
      expect(copies()).toHaveLength(1);
      expect(useTabs.getState().activePane).not.toBe(first);
      await controller.openInput(input, { pane: first });
      expect(copies()).toHaveLength(1);
      expect(useTabs.getState().activePane).toBe(first);
      await controller.openInOpposite(first, copies()[0]!.id);
      expect(copies()).toHaveLength(1);
      expect(close).not.toHaveBeenCalled();
      await controller.closeInput(input.key);
      expect(close).toHaveBeenCalledExactlyOnceWith(input);
    } finally {
      dispose();
    }
  });
  it.each(["pane", "side"])(
    "does not move or activate a singleton after a newer tab selection (%s)",
    async (destination) => {
      const dispose = registerEditorKind({
        kind: "singleton-probe",
        title: () => "Probe",
        component: () => null,
        singleton: true,
      });
      controller = new EditorController(createMemoryBackend({ "/p/a.ts": "one", "/p/b.ts": "two" }));
      controller.start();
      const input = { kind: "singleton-probe", key: "single:1" };
      try {
        await controller.openFile("/p/a.ts");
        const first = useTabs.getState().activePane;
        await controller.openInput(input);
        await controller.split(first, "row");
        const second = useTabs.getState().activePane;
        await controller.openFile("/p/b.ts");
        const secondPane = useTabs.getState().panes[second]!;
        const file = secondPane.tabs.find((tab) => tab.input.path === "/p/b.ts")!;
        const crew = secondPane.tabs.find((tab) => tab.input.key === input.key)!;
        controller.activate(second, crew.id, false);
        const opening = controller.openInput(input, destination === "pane" ? { pane: first } : { side: true });
        controller.activate(second, file.id, false);
        await opening;
        const state = useTabs.getState();
        expect(state.activePane).toBe(second);
        expect(state.panes[second]?.active).toBe(file.id);
        expect(state.panes[second]?.tabs.some((tab) => tab.id === crew.id)).toBe(true);
        expect(
          Object.values(state.panes)
            .flatMap((pane) => pane.tabs)
            .filter((tab) => tab.input.key === input.key),
        ).toHaveLength(1);
      } finally {
        dispose();
      }
    },
  );
  it("notifies once when the last split showing an input closes", async () => {
    const close = vi.fn();
    const tabClose = vi.fn();
    const dispose = registerEditorKind({
      kind: "close-probe",
      title: () => "Probe",
      component: () => null,
      onClose: close,
      onTabClose: tabClose,
    });
    controller = new EditorController(createMemoryBackend({}));
    controller.start();
    const input = { kind: "close-probe", key: "close-probe:1" };
    try {
      await controller.openInput(input);
      controller.split(useTabs.getState().activePane, "row");
      const panes = Object.values(useTabs.getState().panes);
      expect(panes).toHaveLength(2);
      const firstTabId = panes[0]!.tabs[0]!.id;
      const secondTabId = panes[1]!.tabs[0]!.id;
      await controller.closeTab(panes[0]!.id, firstTabId);
      expect(tabClose).toHaveBeenCalledExactlyOnceWith(firstTabId, input);
      expect(close).not.toHaveBeenCalled();
      await controller.closeInput(input.key);
      expect(tabClose).toHaveBeenCalledTimes(2);
      expect(tabClose).toHaveBeenLastCalledWith(secondTabId, input);
      expect(close).toHaveBeenCalledExactlyOnceWith(input);
    } finally {
      dispose();
    }
  });
});
