/**
 * A folder opened for the first time: nothing of upstream's is shown, and so nothing is
 * mounted, until it is known whether the folder is a game. A game then has its own layout and
 * upstream's Project view was never in its window; any other folder has upstream's default.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useProject } from "@/platform/project";
import { provideEditorService, provideToolWindowService, type EditorService } from "@/workbench/contributions";
import {
  defaultLayoutSnapshot,
  loadToolWindowLayout,
  resetToolWindowLayout,
  setToolWindowSize,
  toolWindowLayoutSnapshot,
  toolWindowServiceImpl,
  useToolWindowLayout,
} from "@/workbench/toolwindows/store";
import {
  arrangePlainFolder,
  codeSnapshot,
  enterStudioProject,
  installFirstLayout,
  resetStudioLayout,
  setStudioLayout,
  studioSnapshot,
} from "./layout";

const ROOT = "/games/from-elsewhere";
/** Upstream's Project view, the window its default layout shows. */
const PROJECT_VIEW = defaultLayoutSnapshot().visible.left!;
const shown = () => Object.values(useToolWindowLayout.getState().visible).filter(Boolean);
const mounted = () => [...useToolWindowLayout.getState().mounted];
/** The folder opens in this window, as the workbench loads its layout when the project changes. */
const open = (root: string) => {
  useProject.setState({ project: { root } as never });
  loadToolWindowLayout(root);
};

let stop: () => void;
beforeEach(() => {
  localStorage.clear();
  resetStudioLayout();
  resetToolWindowLayout();
  provideEditorService({ openInput: async () => {}, closeInput: async () => true } as unknown as EditorService);
  provideToolWindowService(toolWindowServiceImpl);
  stop = installFirstLayout();
});
afterEach(() => {
  stop();
  useProject.setState({ project: null });
});

describe("a folder opened for the first time", () => {
  it("shows and mounts nothing until it is known what it is", () => {
    expect(PROJECT_VIEW).toBe("project");
    open(ROOT);
    expect(shown()).toEqual([]);
    expect(mounted()).toEqual([]);
  });

  it("is a game: its own layout, and upstream's Project view was never mounted in its window", () => {
    open(ROOT);
    enterStudioProject(ROOT);
    const base = defaultLayoutSnapshot();
    expect(toolWindowLayoutSnapshot().visible).toEqual(studioSnapshot(base).visible);
    expect(mounted()).not.toContain(PROJECT_VIEW);
    // Among the files it is what it always was the first time: laid over upstream's default.
    setStudioLayout("code");
    expect(toolWindowLayoutSnapshot()).toEqual({ ...codeSnapshot(base), maximizedWindows: {} });
    expect(mounted()).not.toContain(PROJECT_VIEW);
  });

  it("is not a game: upstream's default layout, as upstream gives it", () => {
    open(ROOT);
    arrangePlainFolder(ROOT);
    expect(toolWindowLayoutSnapshot()).toEqual(defaultLayoutSnapshot());
    expect(mounted()).toEqual([PROJECT_VIEW]);
    // Arranged once: what the person does with it afterwards is theirs.
    setToolWindowSize("left", 312);
    arrangePlainFolder(ROOT);
    expect(toolWindowLayoutSnapshot().sizes.left).toBe(312);
  });
});

describe("a folder that has a layout, or is not this window's to look at", () => {
  it("opens as it was left", () => {
    open(ROOT);
    arrangePlainFolder(ROOT);
    setToolWindowSize("bottom", 222);
    const left = toolWindowLayoutSnapshot();
    open("/games/another");
    open(ROOT);
    expect(toolWindowLayoutSnapshot()).toEqual(left);
    // And a game found in it later is laid over what it had.
    enterStudioProject(ROOT);
    setStudioLayout("code");
    expect(toolWindowLayoutSnapshot().sizes.bottom).toBe(222);
  });

  it("keeps upstream's default where the folder is not the one this window looks at for a game", () => {
    useProject.setState({ project: { root: ROOT } as never });
    loadToolWindowLayout(`ssh://host${ROOT}`);
    expect(shown()).toEqual([PROJECT_VIEW]);
  });

  it("keeps upstream's default when nothing of ours gives a first layout", () => {
    stop();
    open(ROOT);
    expect(shown()).toEqual([PROJECT_VIEW]);
  });
});
