/**
 * The conversation a game showed last comes back with the game: after a restart the
 * column once stood on the page a new conversation starts from, whatever had been open.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
import type { AgentTask } from "@/bindings";
import { openHome, openTask, useAgents } from "@/features/agents/store";
import { provideEditorService, provideToolWindowService, type EditorService } from "@/workbench/contributions";
import { toolWindowServiceImpl } from "@/workbench/toolwindows/store";
import { keptConversation, watchKeptConversation } from "./keptConversation";
import { useStudioLayout } from "./layout";

const [GAME, OTHER] = ["/games/ballast", "/games/cinder"];
const task = (id: string, status = "ready") =>
  [id, { id, title: id, status, provider: "claude" } as AgentTask] as const;
/** The window's conversations as they are once the project's have loaded. */
const loaded = (...tasks: ReturnType<typeof task>[]) =>
  useAgents.setState({ loaded: true, tasks: new Map(tasks), sessionLocation: "toolWindow" });
/** The app starts again: the window knows no open conversation, and the game's are not loaded yet. */
const startAgain = () => useAgents.setState({ loaded: false, tasks: new Map(), docked: null, homeOpen: false });
const shown = () => useAgents.getState().docked;

const before = useAgents.getState();
let stop = () => {};
beforeEach(() => {
  localStorage.clear();
  provideEditorService({ closeInput: async () => true, openTabs: () => [] } as unknown as EditorService);
  provideToolWindowService(toolWindowServiceImpl);
  useAgents.setState({ ...before, sessionLocation: "toolWindow" }, true);
  useStudioLayout.setState({ layout: "studio" });
});
afterEach(() => {
  stop();
  useStudioLayout.setState({ layout: null });
});

describe("the conversation a game showed last", () => {
  it("is in the column again after a restart, once the game's conversations have loaded", () => {
    loaded(task("crate"), task("lamps"));
    stop = watchKeptConversation(GAME);
    openTask("lamps");
    expect(keptConversation(GAME)).toBe("lamps");
    stop();
    startAgain();
    stop = watchKeptConversation(GAME);
    // Not before they are there: nothing is opened, and nothing is forgotten.
    expect(shown()).toBeNull();
    loaded(task("crate"), task("lamps"));
    expect(shown()).toBe("lamps");
    expect(keptConversation(GAME)).toBe("lamps");
  });

  it("waits for the game's window, with its conversation beside the game", () => {
    localStorage.setItem("coldwave.studio.conversation.1", JSON.stringify({ [GAME]: "crate" }));
    useStudioLayout.setState({ layout: null });
    loaded(task("crate"));
    useAgents.setState({ sessionLocation: "editor" });
    stop = watchKeptConversation(GAME);
    expect(shown()).toBeNull();
    useStudioLayout.setState({ layout: "code" });
    expect(shown()).toBeNull();
    useAgents.setState({ sessionLocation: "toolWindow" });
    expect(shown()).toBe("crate");
  });

  it("is the page a new one starts from when the person left the game there, or the one kept is gone or put away", () => {
    loaded(task("crate"), task("old", "archived"));
    stop = watchKeptConversation(GAME);
    openTask("crate");
    openHome();
    expect(keptConversation(GAME)).toBeNull();
    stop();
    for (const kept of ["gone", "old"]) {
      localStorage.setItem("coldwave.studio.conversation.1", JSON.stringify({ [GAME]: kept }));
      startAgain();
      loaded(task("crate"), task("old", "archived"));
      stop = watchKeptConversation(GAME);
      expect(shown(), kept).toBeNull();
      stop();
    }
  });

  it("is each game's own, and a project closing forgets nothing", () => {
    loaded(task("crate"));
    stop = watchKeptConversation(GAME);
    openTask("crate");
    // The project closes: the window's conversations are emptied in one go.
    startAgain();
    expect(keptConversation(GAME)).toBe("crate");
    stop();
    loaded(task("moon"));
    stop = watchKeptConversation(OTHER);
    expect(shown()).toBeNull();
    openTask("moon");
    expect([keptConversation(GAME), keptConversation(OTHER)]).toEqual(["crate", "moon"]);
  });
});
