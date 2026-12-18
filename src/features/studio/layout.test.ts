import { useAgents } from "@/features/agents/store";
import { PROJECT_WIDGET, SEARCH_ENTRY } from "@/workbench/mainToolbar";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getContext } from "@/platform/context";
import { setLocale } from "@/platform/i18n";
import { useChromeFilter } from "@/workbench/chromeFilter";
import {
  provideEditorService,
  provideToolWindowService,
  registerToolWindow,
  type EditorService,
} from "@/workbench/contributions";
import {
  defaultLayoutSnapshot,
  hideAllToolWindows,
  loadToolWindowLayout,
  resetToolWindowLayout,
  setToolWindowSize,
  setToolWindowSplit,
  toolWindowLayoutSnapshot,
  toolWindowServiceImpl,
  useToolWindowLayout,
} from "@/workbench/toolwindows/store";
import { getAction, isActionEnabled } from "@/platform/actions";
import { installDistractionFree, isDistractionFree, setDistractionFree } from "@/workbench/distractionFree";
import { installToolWindowActions } from "@/workbench/toolwindows/actions";
import { saveLayout, useToolWindowLayouts } from "@/workbench/toolwindows/layouts";
import {
  enterStudioProject,
  leaveStudioProject,
  codeSnapshot,
  focusSnapshot,
  resetStudioLayout,
  setStudioLayout,
  studioSnapshot,
  toggleColumn,
  toggleFocus,
  toggleStudioLayout,
  useStudioLayout,
} from "./layout";
import { useStudio } from "./store";

const openInput = vi.fn(async () => {});
const closeInput = vi.fn(async () => true);
/** A tool window shown in a slot, as its action or its shortcut shows it. */
const dock = (slot: "left" | "right", id: string) =>
  useToolWindowLayout.setState((s) => ({ visible: { ...s.visible, [slot]: id } }));
const ROOT = "/games/first";

beforeEach(() => {
  localStorage.clear();
  resetStudioLayout();
  resetToolWindowLayout();
  openInput.mockClear();
  closeInput.mockClear();
  provideEditorService({ openInput, closeInput } as unknown as EditorService);
  provideToolWindowService(toolWindowServiceImpl);
  loadToolWindowLayout(ROOT);
  // Upstream's conversation window: only a registered window can be given the frame.
  registerToolWindow({ id: "agents", title: "Agents", icon: "agents", anchor: "right", component: () => null });
  // The column's top panes: what is picked beside the game, and the game beside the files.
  for (const id of ["studio.inspector", "studio.game"])
    registerToolWindow({ id, title: id, icon: "sliders", anchor: "right", component: () => null });
});

describe("the Studio and Code layouts", () => {
  it("gives the game the window, the things over the assets at its left, and one column at its right: the Inspector over the conversation", () => {
    const base = defaultLayoutSnapshot();
    const studio = studioSnapshot(base);
    expect(studio.visible).toEqual({
      left: "studio.scene",
      "left-split": null,
      bottom: null,
      "bottom-split": null,
      right: "studio.inspector",
      "right-split": "agents",
    });
    // Both are windows of the workbench in the two areas of its right side: what is picked
    // on top, and upstream's own conversation under it, with the divider a person can drag.
    expect(studio.placements["studio.inspector"]).toEqual({ anchor: "right", split: false });
    expect(studio.placements.agents).toEqual({ anchor: "right", split: true });
    expect(studio.placements["studio.scene"]).toEqual({ anchor: "left", split: false });
    // The frame's columns: 248 at the left, 340 at the right.
    expect(studio.sizes).toMatchObject({ left: 248, right: 340, bottom: base.sizes.bottom });
    expect(studio.splits.right).toBeCloseTo(446 / 824);
    // Nothing else shows until it is asked for.
    expect(Object.values(studio.visible).filter(Boolean)).toHaveLength(3);
  });

  it("opens a game as one surface the first time: its own header, no bars, the game in place of the editors", () => {
    const code = toolWindowLayoutSnapshot();
    enterStudioProject(ROOT);
    expect(useStudioLayout.getState().layout).toBe("studio");
    expect(getContext()["studio.layout"]).toBe("studio");
    expect(toolWindowLayoutSnapshot().visible.left).toBe("studio.scene");
    // The game is the surface itself, not a tab among editors.
    expect(openInput).not.toHaveBeenCalled();
    const filter = useChromeFilter.getState().filter!;
    expect(filter.surface).toBeDefined();
    expect(filter.bars).toBe(false);
    expect(
      ["run.widget", "build.project", "vcs.branch", "project", "studio.layout", "studio.meta"].map((id) =>
        filter.titleItem!(id),
      ),
    ).toEqual([false, false, false, false, true, true]);
    expect(
      ["debug", "database", "run", "studio.scene", "agents", "terminal"].map((id) => filter.stripeButton!(id)),
    ).toEqual([false, false, false, true, true, true]);

    setStudioLayout("code");
    expect(useStudioLayout.getState().layout).toBe("code");
    // Among the files the column is the same one, as wide, with the live game in its top
    // pane, never a tab; everything else is as it was.
    expect(toolWindowLayoutSnapshot()).toEqual(codeSnapshot(code));
    expect(toolWindowLayoutSnapshot().visible).toMatchObject({ right: "studio.game", "right-split": "agents" });
    expect(toolWindowLayoutSnapshot().sizes).toMatchObject({ left: 248, right: 340 });
    expect(openInput).not.toHaveBeenCalled();
    expect(closeInput).toHaveBeenCalledWith("studio.display");
    // The files of a game keep the game's header, and the strips and status bar keep what a game needs.
    const files = useChromeFilter.getState().filter!;
    expect(files.surface).toBeUndefined();
    expect(files.bars).toBeUndefined();
    // No strips: the column is opened and closed by its switch in the title bar, the files are
    // the left column, and the status is a line under the editors, not across the window.
    expect(files).toMatchObject({ rightStripe: false, leftStripe: false, statusUnderEditors: true });
    expect(files.gear).toBe(false);
    expect(
      ["run.widget", "vcs.branch", "project", "studio.layout", "studio.meta"].map((id) => files.titleItem!(id)),
    ).toEqual([false, false, false, true, true]);
    expect(
      [
        // A game's files by kind, where upstream's Project tree was.
        "studio.files",
        "find",
        "commit",
        "problems",
        "terminal",
        "agents",
        "studio.game",
        "database",
        "bookmarks",
        "debug",
      ].map((id) => files.stripeButton!(id)),
    ).toEqual([true, true, true, true, true, true, true, false, false, false]);
    expect(
      ["studio.engine", "studio.problems", "studio.engineInUse", "plugins.accounts", "vim.mode", "agents.status"].map(
        (id) => files.statusItem!(id),
      ),
    ).toEqual([true, true, true, false, false, false]);
  });

  it("keeps each layout's own tool windows across switches and remembers the choice", () => {
    enterStudioProject(ROOT);
    // A person docks the classic list of the scene beside the game.
    dock("left", "studio.scene");
    toggleStudioLayout();
    const code = toolWindowLayoutSnapshot();
    expect(code.visible.left).not.toBe("studio.scene");
    toggleStudioLayout();
    expect(toolWindowLayoutSnapshot().visible.left).toBe("studio.scene");
    toggleStudioLayout();
    expect(toolWindowLayoutSnapshot()).toEqual(code);

    // The project is opened again later: Code stays, and nothing is rearranged.
    leaveStudioProject();
    expect(useStudioLayout.getState().layout).toBeNull();
    openInput.mockClear();
    enterStudioProject(ROOT);
    expect(useStudioLayout.getState().layout).toBe("code");
    expect(toolWindowLayoutSnapshot()).toEqual(code);
    expect(openInput).not.toHaveBeenCalled();
  });

  it("gives the conversation the window when asked, and gives back what was there", () => {
    enterStudioProject(ROOT);
    dock("left", "studio.scene");
    const game = toolWindowLayoutSnapshot();
    toggleFocus();
    expect(useStudioLayout.getState().layout).toBe("focus");
    expect(getContext()["studio.layout"]).toBe("focus");
    // The conversation's own window, the only one, with the whole frame.
    expect(toolWindowLayoutSnapshot().visible).toEqual(focusSnapshot(game).visible);
    expect(useToolWindowLayout.getState().maximized).toBe("right");
    expect(document.documentElement.dataset.studioFocus).toBe("");
    // It is the same conversation as beside the game: worded as ours, carrying the game.
    expect(useChromeFilter.getState().filter!.conversation?.context).toBeDefined();

    toggleFocus();
    expect(useStudioLayout.getState().layout).toBe("studio");
    expect(toolWindowLayoutSnapshot()).toEqual(game);
    expect(useToolWindowLayout.getState().maximized).toBeNull();
    expect(document.documentElement.dataset.studioFocus).toBeUndefined();

    // From the files it goes back to the files, and the Code layout is as it was left.
    setStudioLayout("code");
    const code = toolWindowLayoutSnapshot();
    toggleFocus();
    toggleFocus();
    expect(useStudioLayout.getState().layout).toBe("code");
    expect(toolWindowLayoutSnapshot()).toEqual(code);
    // And the Game layout kept what was docked in it through both.
    setStudioLayout("studio");
    expect(toolWindowLayoutSnapshot()).toEqual(game);
  });

  it("ends when the frame is taken back or a view is chosen, and is remembered when the project opens again", () => {
    enterStudioProject(ROOT);
    toggleFocus();
    // Restore Size, or another window shown, takes the frame back.
    useToolWindowLayout.setState({ maximized: null });
    expect(useStudioLayout.getState().layout).toBe("studio");

    toggleFocus();
    setStudioLayout("code");
    expect(useStudioLayout.getState().layout).toBe("code");
    expect(toolWindowLayoutSnapshot().visible.right).toBe("studio.game");

    toggleFocus();
    leaveStudioProject();
    expect(document.documentElement.dataset.studioFocus).toBeUndefined();
    enterStudioProject(ROOT);
    expect(useStudioLayout.getState().layout).toBe("focus");
    expect(useToolWindowLayout.getState().maximized).toBe("right");
    toggleFocus();
    expect(useStudioLayout.getState().layout).toBe("code");
  });

  it("keeps a docked panel and its width after the user resizes it", () => {
    enterStudioProject(ROOT);
    expect(toolWindowLayoutSnapshot().sizes.right).toBe(340);
    dock("left", "studio.scene");
    setToolWindowSize("right", 420);
    expect(toolWindowLayoutSnapshot().sizes.right).toBe(420);
    // Each layout keeps its own: Code is as it was, and the game comes back as it was left.
    toggleStudioLayout();
    expect(toolWindowLayoutSnapshot().sizes.right).not.toBe(420);
    toggleStudioLayout();
    expect(toolWindowLayoutSnapshot()).toMatchObject({ sizes: { right: 420 }, visible: { left: "studio.scene" } });
    // And the project opened again later still has it.
    leaveStudioProject();
    resetToolWindowLayout();
    loadToolWindowLayout(ROOT);
    enterStudioProject(ROOT);
    expect(toolWindowLayoutSnapshot().sizes.right).toBe(420);
  });

  it("keeps the divider where it was dragged, each layout its own, and the project opened again has it", () => {
    enterStudioProject(ROOT);
    setToolWindowSplit("right", 0.7);
    // As two columns, in a wide window, the share is a share of the width, kept apart.
    setToolWindowSplit("columns", 0.4);
    toggleStudioLayout();
    expect(toolWindowLayoutSnapshot().splits.right).not.toBe(0.7);
    setToolWindowSplit("right", 0.35);
    toggleStudioLayout();
    expect(toolWindowLayoutSnapshot().splits).toMatchObject({ right: 0.7, columns: 0.4 });
    toggleStudioLayout();
    expect(toolWindowLayoutSnapshot().splits.right).toBe(0.35);
    // Through Focus and back it is where it was.
    toggleFocus();
    toggleFocus();
    expect(toolWindowLayoutSnapshot().splits.right).toBe(0.35);
    leaveStudioProject();
    resetToolWindowLayout();
    loadToolWindowLayout(ROOT);
    enterStudioProject(ROOT);
    expect(useStudioLayout.getState().layout).toBe("code");
    expect(toolWindowLayoutSnapshot().splits.right).toBe(0.35);
    setStudioLayout("studio");
    expect(toolWindowLayoutSnapshot().splits).toMatchObject({ right: 0.7, columns: 0.4 });
  });

  it("hides the column whole and brings it back whole, beside the game and beside the files", () => {
    enterStudioProject(ROOT);
    const game = toolWindowLayoutSnapshot();
    const right = () => {
      const { visible } = toolWindowLayoutSnapshot();
      return [visible.right, visible["right-split"]];
    };
    toggleColumn();
    expect(right()).toEqual([null, null]);
    toggleColumn();
    // As it was: the same panes, as wide, the divider where it was.
    expect(toolWindowLayoutSnapshot()).toMatchObject({ visible: game.visible, sizes: game.sizes, splits: game.splits });
    // One pane closed by hand: the column goes, and comes back with both.
    useToolWindowLayout.setState((s) => ({ visible: { ...s.visible, "right-split": null } }));
    toggleColumn();
    expect(right()).toEqual([null, null]);
    toggleColumn();
    expect(right()).toEqual(["studio.inspector", "agents"]);

    setStudioLayout("code");
    toggleColumn();
    expect(right()).toEqual([null, null]);
    toggleColumn();
    expect(right()).toEqual(["studio.game", "agents"]);
    // With the conversation alone in the window, the column brings the layout back.
    toggleFocus();
    toggleColumn();
    expect(useStudioLayout.getState().layout).toBe("code");
    expect(right()).toEqual(["studio.game", "agents"]);
  });

  it("puts the way to the conversation alone in the conversation's own head, in every layout of a game", () => {
    enterStudioProject(ROOT);
    const control = () => useChromeFilter.getState().filter!.windowControl;
    expect(control()?.("agents")).toBeDefined();
    expect(control()?.("studio.inspector")).toBeUndefined();
    toggleFocus();
    expect(control()?.("agents")).toBeDefined();
    setStudioLayout("code");
    expect(control()?.("agents")).toBeDefined();
    // Among the files the live game has a head of its own too: "Game", its scene, the window.
    const filter = useChromeFilter.getState().filter!;
    expect([filter.windowHead?.("studio.game"), control()?.("studio.game")].every(Boolean)).toBe(true);
    expect(control()?.("project")).toBeUndefined();
    leaveStudioProject();
    expect(control()).toBeUndefined();
  });

  it("stands the column's panes side by side in a wide window, the windows edge to edge, beside the game and the files", () => {
    enterStudioProject(ROOT);
    expect(useChromeFilter.getState().filter).toMatchObject({ columnsFrom: 1860, columnsSecond: 420, flat: true });
    setStudioLayout("code");
    expect(useChromeFilter.getState().filter).toMatchObject({ columnsFrom: 1860, columnsSecond: 420, flat: true });
    // A plain folder has its own windows where they were.
    leaveStudioProject();
    expect(useChromeFilter.getState().filter!.columnsFrom).toBeUndefined();
    expect(useChromeFilter.getState().filter!.flat).toBeUndefined();
  });

  it("asks what should be in a game with nothing in it yet, and what should change once there is", () => {
    useStudio.setState({ phase: "ready", entities: [] });
    enterStudioProject(ROOT);
    const placeholder = () => useChromeFilter.getState().filter!.conversation!.placeholder;
    expect(placeholder()).toBe("Say what should be here");
    useStudio.setState({ entities: [{ id: "e1", name: "hero" }] as never });
    expect(placeholder()).toBe("Say what should change");
    useStudio.setState({ entities: [] });
    expect(placeholder()).toBe("Say what should be here");
    useStudio.setState({ phase: "idle" as never, entities: [] });
  });

  it("words the conversation again in the language chosen while a game is open, with no restart", async () => {
    useStudio.setState({ phase: "ready", entities: [{ id: "e1", name: "hero" }] as never });
    enterStudioProject(ROOT);
    const said = () => useChromeFilter.getState().filter!.conversation!;
    expect([said().placeholder, said().prompt]).toEqual([
      "Say what should change",
      "Or point at something in the game.",
    ]);
    await setLocale("zh");
    try {
      expect([said().placeholder, said().prompt]).toEqual(["说说该改什么", "或者指向游戏中的某个东西。"]);
    } finally {
      await setLocale("en");
    }
    expect(said().placeholder).toBe("Say what should change");
    useStudio.setState({ phase: "idle" as never, entities: [] });
  });

  it("says to answer while the open conversation's agent waits on the person, and goes back once answered", () => {
    useStudio.setState({ phase: "ready", entities: [{ id: "e1", name: "hero" }] as never });
    enterStudioProject(ROOT);
    const placeholder = () => useChromeFilter.getState().filter!.conversation!.placeholder;
    const asked = (chosen: string | null) =>
      useAgents.setState({
        docked: "t1",
        homeOpen: false,
        entries: new Map([["t1", [{ type: "question", id: "q1", chosen } as never]]]),
      });
    asked(null);
    expect(placeholder()).toBe("Answer in your own words, or press an answer");
    asked("Heavy, as it is");
    expect(placeholder()).toBe("Say what should change");
    // A new conversation is not the one that asked.
    asked(null);
    useAgents.setState({ homeOpen: true });
    expect(placeholder()).toBe("Say what should change");
    useAgents.setState({ docked: null, homeOpen: false, entries: new Map() });
    useStudio.setState({ phase: "idle" as never, entities: [] });
  });

  it("waits for the project's tool window layout before arranging it", () => {
    enterStudioProject("/games/second");
    expect(useStudioLayout.getState().layout).toBeNull();
    loadToolWindowLayout("/games/second");
    expect(useStudioLayout.getState().layout).toBe("studio");
  });

  it("shows a folder that is not a game as a plain editor", () => {
    enterStudioProject(ROOT);
    leaveStudioProject();
    const filter = useChromeFilter.getState().filter!;
    // Files, search, source control, the terminal and the conversation stay.
    for (const id of ["project", "find", "commit", "git", "terminal", "agents"]) {
      expect(filter.stripeButton!(id), id).toBe(true);
    }
    for (const id of [PROJECT_WIDGET, "vcs.branch", SEARCH_ENTRY]) expect(filter.titleItem!(id), id).toBe(true);
    expect(filter.statusItem!("editor.caret")).toBe(true);
    // Run configurations, databases, devices, accounts and what a plugin adds are not drawn.
    for (const id of ["run", "debug", "database", "logcat", "services", "crew", "studio.scene"]) {
      expect(filter.stripeButton!(id), id).toBe(false);
    }
    for (const id of ["run.widget", "build.project"]) expect(filter.titleItem!(id), id).toBe(false);
    for (const id of ["plugins.accounts", "plugin.crew.status", "remote.location", "python.interpreter"]) {
      expect(filter.statusItem!(id), id).toBe(false);
    }
    expect(filter.moreWindows).toBe(false);
    // The settings gear and the project's colour are the editor's own.
    expect(filter.gear).toBeUndefined();
    expect(filter.surface).toBeUndefined();
  });

  it("does nothing outside a game project", () => {
    setStudioLayout("studio");
    toggleStudioLayout();
    expect(useStudioLayout.getState().layout).toBeNull();
    expect(useChromeFilter.getState().filter).toBeNull();
  });
});

describe("a game's panels leave view only by the layout's own controls", () => {
  it("has no hiding them all at once in a game, and a plain folder keeps it", () => {
    const off = installToolWindowActions();
    const hideAll = () => isActionEnabled(getAction("toolwindow.hideAll")!);
    expect(hideAll()).toBe(true);
    enterStudioProject(ROOT);
    setStudioLayout("code");
    // The editor tab's double-click runs this action: in a game it does nothing.
    expect(hideAll()).toBe(false);
    setStudioLayout("studio");
    expect(hideAll()).toBe(false);
    leaveStudioProject();
    expect(hideAll()).toBe(true);
    off();
  });

  it("brings back panels hidden all at once and kept with the layout, as the game opens", () => {
    enterStudioProject(ROOT);
    setStudioLayout("code");
    // An earlier hide-all, kept with the Code layout (as a restart keeps it).
    hideAllToolWindows();
    expect(Object.values(useToolWindowLayout.getState().visible).some(Boolean)).toBe(false);
    setStudioLayout("studio");
    setStudioLayout("code");
    expect(useToolWindowLayout.getState().visible.right).not.toBeNull();
    expect(useToolWindowLayout.getState().stashed).toBeNull();
    // And from a restart: the project's layout opened again.
    hideAllToolWindows();
    leaveStudioProject();
    loadToolWindowLayout(ROOT);
    enterStudioProject(ROOT);
    expect(useToolWindowLayout.getState().visible.right).not.toBeNull();
  });
});

describe("in a game nothing but the bar's buttons takes the game out of view", () => {
  // With a project open and a tool window focused, as when the keys or the menus reach them.
  const enabled = (id: string) =>
    isActionEnabled(getAction(id)!, { ...getContext(), projectOpen: true, toolWindowFocus: true, popupOpen: false });

  it("has no entering Distraction Free in a game, leaves one kept from before as the game opens, and a plain folder keeps it", () => {
    const off = installDistractionFree();
    expect(enabled("editor.toggleZen")).toBe(true);
    setDistractionFree(true);
    // A plain folder keeps upstream's: the mode stays, kept for the next start.
    expect(localStorage.getItem("openidea.distractionFree")).toBe("1");
    enterStudioProject(ROOT);
    setStudioLayout("code");
    expect(isDistractionFree()).toBe(false);
    expect(enabled("editor.toggleZen")).toBe(false);
    leaveStudioProject();
    expect(enabled("editor.toggleZen")).toBe(true);
    off();
  });

  it("has no maximizing one window in a game", () => {
    const off = installToolWindowActions();
    expect(enabled("toolwindow.maximize")).toBe(true);
    enterStudioProject(ROOT);
    setStudioLayout("code");
    expect(enabled("toolwindow.maximize")).toBe(false);
    off();
  });

  it("does not hide the game, the Inspector or the conversation by Hide Active or Close Content, and hides any other", () => {
    const off = installToolWindowActions();
    enterStudioProject(ROOT);
    setStudioLayout("code");
    useToolWindowLayout.setState({ focused: "studio.game" });
    expect(enabled("toolwindow.hideActive")).toBe(false);
    useToolWindowLayout.setState({ focused: "agents" });
    expect(enabled("toolwindow.hideActive")).toBe(false);
    useToolWindowLayout.setState({ focused: "find" });
    expect(enabled("toolwindow.hideActive")).toBe(true);
    useToolWindowLayout.setState({ focused: "studio.game" });
    const before = useToolWindowLayout.getState().visible;
    void getAction("toolwindow.closeContent")!.run({ ctx: {} });
    expect(useToolWindowLayout.getState().visible).toEqual(before);
    off();
  });

  it("has no restoring a named layout in a game, and a plain folder's named layouts are there, untouched, after it", () => {
    const off = installToolWindowActions();
    saveLayout("Reading");
    const kept = JSON.stringify(useToolWindowLayouts.getState());
    enterStudioProject(ROOT);
    setStudioLayout("code");
    for (const id of ["layout.restore", "layout.restoreDefault", "layout.restoreCurrent"])
      expect(enabled(id)).toBe(false);
    leaveStudioProject();
    for (const id of ["layout.restore", "layout.restoreDefault", "layout.restoreCurrent"])
      expect(enabled(id)).toBe(true);
    expect(JSON.stringify(useToolWindowLayouts.getState())).toBe(kept);
    off();
  });
});
