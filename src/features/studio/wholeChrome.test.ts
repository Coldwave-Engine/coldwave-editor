import { beforeEach, describe, expect, it, vi } from "vitest";
import { setEveryTool } from "@/features/engine/features";
import { useChromeFilter } from "@/workbench/chromeFilter";
import { provideEditorService, provideToolWindowService, type EditorService } from "@/workbench/contributions";
import { loadToolWindowLayout, resetToolWindowLayout, toolWindowServiceImpl } from "@/workbench/toolwindows/store";
import { enterStudioProject, leaveStudioProject, resetStudioLayout, useStudioLayout } from "./layout";

const ROOT = "/games/first";
/** A folder that is not a game, as the app shows one: a project was entered and left. */
function plainFolder() {
  enterStudioProject(ROOT);
  leaveStudioProject();
  return useChromeFilter.getState().filter;
}

beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, "", "/");
  resetStudioLayout();
  resetToolWindowLayout();
  provideEditorService({
    openInput: vi.fn(async () => {}),
    closeInput: vi.fn(async () => true),
  } as unknown as EditorService);
  provideToolWindowService(toolWindowServiceImpl);
  loadToolWindowLayout(ROOT);
});

describe("the whole chrome of the editor underneath, in a folder that is not a game", () => {
  it("is not drawn for anyone who did not ask: the folder is the plain editor", () => {
    const filter = plainFolder()!;
    expect(filter.stripeButton!("project")).toBe(true);
    expect(filter.stripeButton!("database")).toBe(false);
    expect(filter.titleItem!("run.widget")).toBe(false);
    expect(filter.statusItem!("remote.location")).toBe(false);
    expect(filter.moreWindows).toBe(false);
  });

  it("is drawn once the person asks for every tool: the tools that setting starts get their buttons", () => {
    setEveryTool(true);
    expect(plainFolder()).toBeNull();
  });

  it("goes again when the person takes the setting back", () => {
    setEveryTool(true);
    expect(plainFolder()).toBeNull();
    setEveryTool(false);
    expect(plainFolder()).not.toBeNull();
  });

  it("follows the setting and nothing else: not the address, and not another value in its place", () => {
    const key = "coldwave.features.everyTool";
    history.replaceState(null, "", `/?${key}=1#${key}=1`);
    expect(plainFolder()).not.toBeNull();
    for (const value of ["0", "true", ""]) {
      localStorage.setItem(key, value);
      expect(plainFolder(), value).not.toBeNull();
    }
  });

  it("does not reach a game: its layouts keep their own filter", () => {
    setEveryTool(true);
    enterStudioProject(ROOT);
    loadToolWindowLayout(ROOT);
    expect(useStudioLayout.getState().layout).toBe("studio");
    expect(useChromeFilter.getState().filter?.surface).toBeDefined();
  });
});
