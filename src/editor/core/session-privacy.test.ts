import { afterEach, describe, expect, it } from "vitest";
import { registerEditorKind } from "@/workbench/contributions";
import { useProject } from "@/platform/project";
import { EditorController, useTabs } from "./controller";
import { createMemoryBackend } from "./backend";
import { initialTabsState, paneIds } from "./model/tabs";
import { loadSession, storeSession, type EditorSession } from "./model/session";

const ROOT = "/session-privacy";
const KEY = `openidea.editorSession.v1:${ROOT}`;
const initialProject = useProject.getState();
let controller: EditorController | undefined;
const disposers: (() => void)[] = [];

afterEach(() => {
  controller?.stop();
  controller = undefined;
  disposers
    .splice(0)
    .reverse()
    .forEach((dispose) => dispose());
  useTabs.setState(initialTabsState(), true);
  useProject.setState(initialProject, true);
  localStorage.removeItem(KEY);
  storeSession("C:/session-privacy", null);
});

function setup() {
  disposers.push(
    registerEditorKind({ kind: "transient", component: () => null, title: () => "Transient", restorable: false }),
    registerEditorKind({ kind: "retired-view", component: () => null, title: () => "Retired", restorable: false }),
    registerEditorKind({ kind: "saved-view", component: () => null, title: () => "Saved", restorable: true }),
  );
  controller = new EditorController(createMemoryBackend({ "/a.ts": "a", "/b.ts": "b" }));
  controller.start();
  return controller;
}

const transient = { kind: "transient", key: "transient:one", data: { url: "http://localhost/legacy-secret" } };
const saved = { kind: "saved-view", key: "saved:one", data: { page: 2 } };

describe("restoring editor kinds with their registered persistence policy", () => {
  it("rewrites legacy inputs before opening while preserving surviving split tabs and file state", async () => {
    const session: EditorSession = {
      version: 1,
      layout: {
        kind: "split",
        dir: "row",
        children: [
          { kind: "pane", tabs: [{ path: "/a.ts", pinned: true }, { input: transient }], active: 1 },
          { kind: "pane", tabs: [{ input: { kind: "retired-view", key: "retired:one" } }], active: 0 },
          { kind: "pane", tabs: [{ input: saved }, { path: "/b.ts", preview: true }], active: 1 },
        ],
      },
      activePane: 2,
      files: { "/a.ts": { anchor: 0, head: 1 }, "/b.ts": { anchor: 1, head: 1, topLine: 0 } },
    };
    storeSession(ROOT, session);
    await setup().restoreSession(ROOT);
    const state = useTabs.getState();
    const panes = paneIds(state).map((id) => state.panes[id]!);
    expect(panes).toHaveLength(2);
    expect(panes[0]!.tabs.map((tab) => tab.input.key)).toEqual(["file:/a.ts"]);
    expect(panes[1]!.tabs.map((tab) => tab.input.key)).toEqual([saved.key, "file:/b.ts"]);
    expect(state.activePane).toBe(panes[1]!.id);
    expect(panes[1]!.active).toBe(panes[1]!.tabs[1]!.id);
    expect(state.closed).toEqual([]);
    const sanitized = loadSession(ROOT)!;
    expect(sanitized).toEqual({
      ...session,
      layout: {
        kind: "split",
        dir: "row",
        children: [
          { kind: "pane", tabs: [{ path: "/a.ts", pinned: true }], active: 0 },
          session.layout.kind === "split" ? session.layout.children[2] : null,
        ],
      },
      activePane: 1,
    });
    expect(localStorage.getItem(KEY)).not.toContain("legacy-secret");
    expect(localStorage.getItem(KEY)).not.toContain("retired-view");
  });

  it.each([true, false])(
    "preserves a kind registered after startup, then honors restorable=%s on save",
    (restorable) => {
      const input = { kind: "late-view", key: "late:one", data: { document: "draft" } };
      storeSession(ROOT, {
        version: 1,
        layout: { kind: "pane", tabs: [{ input }], active: 0 },
        activePane: 0,
        files: {},
      });
      // Browser-dev/perf installs a project before the editor and later feature registrations.
      useProject.setState({
        project: { root: ROOT, name: "Privacy", trusted: true, isGit: false, settings: {} as never },
      });
      const ctrl = setup();
      expect(ctrl.openTabs().map((tab) => tab.input)).toEqual([input]);
      expect(loadSession(ROOT)?.layout).toEqual({ kind: "pane", tabs: [{ input }], active: 0 });
      disposers.push(registerEditorKind({ kind: input.kind, component: () => null, title: () => "Late", restorable }));
      ctrl.saveSession();
      if (restorable) expect(loadSession(ROOT)?.layout).toEqual({ kind: "pane", tabs: [{ input }], active: 0 });
      else expect(localStorage.getItem(KEY)).toBeNull();
    },
  );

  it("removes legacy Windows fallback keys so discarded inputs cannot return on reload", async () => {
    const legacyKeys = [
      String.raw`openidea.editorSession.v1:C:\session-privacy`,
      String.raw`openidea.editorSession.v1:\\?\C:\session-privacy`,
    ];
    const legacy = {
      version: 1,
      layout: { kind: "pane", tabs: [{ input: transient }], active: 0 },
      activePane: 0,
      files: {},
    };
    for (const key of legacyKeys) localStorage.setItem(key, JSON.stringify(legacy));
    await setup().restoreSession("C:/session-privacy");
    expect(loadSession("C:/session-privacy")).toBeNull();
    for (const key of legacyKeys) expect(localStorage.getItem(key)).toBeNull();
    expect(controller!.openTabs()).toEqual([]);
  });

  it("removes a wholly non-restorable saved session without replacing live tabs", async () => {
    const ctrl = setup();
    await ctrl.openInput({ ...saved, key: "saved:live" });
    storeSession(ROOT, {
      version: 1,
      layout: { kind: "pane", tabs: [{ input: transient }], active: 0 },
      activePane: 0,
      files: {},
    });
    await ctrl.restoreSession(ROOT);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(ctrl.openTabs().map((tab) => tab.input.key)).toEqual(["saved:live"]);
    expect(useTabs.getState().closed).toEqual([]);
  });
});
