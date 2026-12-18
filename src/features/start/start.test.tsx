import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { EngineStatus, RecentProject } from "@/platform/ipc";

const openProject = vi.fn();
const choosePath = vi.fn();
const createProject = vi.fn();
const notify = vi.fn();
let recent: RecentProject[] = [];
/** The window has no project: its own list of agents is refused, as the host refuses it (walk, landing). */
let noProject = false;
let templates: string[] = [];
/** The templates the engine was asked to draw, in order. */
let looked: string[] = [];
/** What other folders hold, by full path: the games folder and the games in it. */
let disk: Record<string, string[]> = {};
/** What is kept of each game beside its picture, by folder. */
let shelf: Record<string, { moment: unknown; runSteps: number | null; projects?: string[] }> = {};
/** The scene and first script of the game the engine makes from each template. */
const MADE: Record<string, { scene: string; script: string }> = {
  platformer: { scene: "level.toml", script: "main.luau" },
  pong: { scene: "court.toml", script: "pong.luau" },
};
const trustSet = vi.fn(async (_path: string, _trusted: boolean, _folder: boolean) => ({ status: "ok", data: null }));
let engine: EngineStatus = { project: null, frost: "/bin/frost", frostProblem: null, running: false, playing: false };
/** While set, the engine has not answered yet (its list and its status wait for it). */
let engineAnswers: Promise<void> | null = null;

vi.mock("@/platform/ipc", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/platform/ipc")>();
  return {
    ...real,
    isTauri: () => true,
    commands: {
      ...real.commands,
      recentProjects: async () => recent,
      engineTemplates: async () => {
        await engineAnswers;
        return {
          status: "ok",
          data: templates.map((name) => ({
            name,
            about: name === "chess" ? "Chess: two kings and their armies." : null,
          })),
        };
      },
      agentProviders: async () =>
        noProject
          ? { status: "error", error: { kind: "notFound", message: "no project is open in this window" } }
          : { status: "ok", data: agents },
      engineAgentsInstalled: async () => ({ status: "ok", data: agents.filter((a) => a.installed) }),
      engineStatus: async () => {
        await engineAnswers;
        return { status: "ok", data: engine };
      },
      engineCreateProject: (_frost: string | null, template: string, dir: string) => createProject(template, dir),
      // The session up to the moment it was left; a game whose files changed since has none.
      engineRunStrip: async (_frost: string | null, path: string) => ({
        status: "ok",
        data: {
          pictures: path.endsWith("lantern-hall")
            ? [60, 300, 540].map((step) => ({ step, url: `data:image/png;base64,run-${step}` }))
            : [],
          changed: path.endsWith("/old"),
          changedFile: path.endsWith("/old") ? "lift.luau" : null,
          changedAtMs: path.endsWith("/old") ? Date.now() - 86_400_000 : null,
        },
      }),
      engineFirstPicture: async () => ({ status: "ok", data: null }),
      engineShelf: async (paths: string[]) => ({
        status: "ok",
        data: paths.map(
          (path) => shelf[path] ?? { moment: null, runSteps: path.endsWith("lantern-hall") ? 300 : null },
        ),
      }),
      engineTemplateLook: async (_frost: string | null, id: string) => (
        looked.push(id),
        {
          status: "ok",
          data: {
            picture: `data:image/png;base64,${id}`,
            strip: id === "pong" ? [60, 600].map((step) => ({ step, url: `data:image/png;base64,pong-${step}` })) : [],
            runSteps: id === "pong" ? 2124 : null,
          },
        }
      ),
      fsReadDir: async (path: string) => {
        // Your games' folders are on disk: the start screen asks, and leaves a gone one off the list.
        const names = disk[path] ?? (recent.some((r) => r.path === path) ? [] : undefined);
        if (!names) return { status: "error", error: { kind: "notFound", message: `${path} does not exist` } };
        return {
          status: "ok",
          data: names.map((name) =>
            name.endsWith("/")
              ? { name: name.slice(0, -1), kind: "dir" }
              : { name: name.replace(/@$/, ""), kind: name.endsWith("@") ? "symlink" : "file" },
          ),
        };
      },
      projectTrustSet: (path: string, trusted: boolean, folder: boolean) => trustSet(path, trusted, folder),
      wslResolve: async () => null,
    },
  };
});
vi.mock("@/platform/project", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/platform/project")>();
  return { ...real, openProject: (path: string) => openProject(path) };
});
vi.mock("@/platform/choosePath", () => ({ choosePath: (o: unknown) => choosePath(o) }));
vi.mock("@tauri-apps/api/path", () => ({ homeDir: async () => "/Users/me/" }));
vi.mock("@/workbench/contributions", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/workbench/contributions")>();
  return { ...real, notifications: () => ({ notify }) };
});

import { registerActions } from "@/platform/actions";
import { usePlatform } from "@/platform/platformInfo";
import { useProject } from "@/platform/project";
import { useWorkbenchSlots } from "@/workbench/contributions";
import { useAgents } from "@/features/agents/store";
import { startActions } from "./actions";
import { activate } from "./index";
import {
  _resetStartForTests,
  agentTask,
  askName,
  baseTemplate,
  createNamed,
  freeName,
  loadStart,
  makeFromPrompt,
  newGame,
  offered,
  openedLabel,
  setBaseTemplate,
  tildify,
  useStart,
} from "./model";
import { NameDialog } from "./NamePanel";
import { Landing } from "./Landing";

let actions: () => void = () => {};
let agents: { id: string; name: string; installed: boolean }[] = [];

const EXISTS = "/games/boat already has files in it; choose an empty folder";

beforeEach(() => {
  recent = [];
  templates = ["platformer", "pong"];
  agents = [];
  engine = { project: null, frost: "/bin/frost", frostProblem: null, running: false, playing: false };
  openProject.mockReset().mockResolvedValue({});
  choosePath.mockReset().mockResolvedValue("/games/boat");
  createProject.mockReset().mockImplementation(async (template: string, dir: string) => ({
    status: "ok",
    data: { folder: dir, scene: MADE[template]?.scene ?? null, script: MADE[template]?.script ?? null },
  }));
  notify.mockReset();
  disk = {};
  shelf = {};
  trustSet.mockClear();
  engineAnswers = null;
  looked = [];
  localStorage.removeItem("coldwave.start.kept");
  _resetStartForTests();
  useProject.setState({ project: null, opening: false });
  usePlatform.setState({ version: "0.1.48" });
  // The screen's buttons run the feature's actions, as they do once it is activated.
  actions = registerActions(startActions());
});

afterEach(() => actions());

describe("start screen", () => {
  it("opens on the game last worked on, where it was left, with Continue; the others under it", async () => {
    const now = Date.now();
    recent = [
      { path: "/Users/me/Documents/Coldwave/old", name: "old", openedAtMs: now - 3 * 86_400_000, branch: null },
      {
        path: "/Users/me/Documents/Coldwave/lantern-hall",
        name: "lantern-hall",
        openedAtMs: now - 18 * 60_000,
        branch: null,
      },
    ];
    shelf = {
      "/Users/me/Documents/Coldwave/lantern-hall": {
        moment: {
          step: 384,
          scene: "room1",
          seconds: 6.4,
          keptAtMs: now - 18 * 60_000,
          notes: {
            trial: 2,
            trialFile: "ball.luau",
            test: { passed: true, runs: 3, failed: 0, step: null, line: "", own: true },
          },
        },
        runSteps: 600,
      },
      "/Users/me/Documents/Coldwave/old": {
        moment: { step: 900, scene: "level", seconds: 15, keptAtMs: now - 3 * 86_400_000 },
        runSteps: null,
        // A folder that holds two games.
        projects: ["game.toml", "game3d.toml"],
      },
    };
    render(<Landing />);
    expect(await screen.findByText("room1 · 0:06.4 · step 384")).toBeTruthy();
    expect(screen.getByText("You left it 18 minutes ago")).toBeTruthy();
    expect(screen.getByText("replays your session to 0:06.4")).toBeTruthy();
    // What the editor knew of it when it was left: its changes on trial, its test.
    expect(screen.getByText("2 changes on trial")).toBeTruthy();
    expect(screen.getByText("ball.luau")).toBeTruthy();
    // Its test is the run it records: the transport's words, and the card's.
    expect(screen.getByText("The run is the test, and it passes")).toBeTruthy();
    expect(screen.getByText("3 of 3 · 600 steps")).toBeTruthy();
    expect(screen.getByText("The run passes its test")).toBeTruthy();
    const cards = within(screen.getByRole("listbox", { name: "Your games" })).getAllByRole("option");
    expect(cards.map((c) => c.getAttribute("aria-label"))).toEqual(["lantern-hall", "old"]);
    expect(cards[0]!.getAttribute("aria-selected")).toBe("true");
    // The other's files changed since it was left: it cannot come back the same.
    expect(await within(cards[1]!).findByText("Files changed since")).toBeTruthy();
    // It holds two games: its card says so before when.
    expect(within(cards[1]!).getByText(/^2 projects · /)).toBeTruthy();
    expect(within(cards[0]!).queryByText(/projects ·/)).toBeNull();
    // Continue opens it and asks its view to come back where it was left.
    const asked = vi.fn();
    const off = registerActions([{ id: "studio.game.openWhereLeft", title: "Left", run: ({ arg }) => asked(arg) }]);
    fireEvent.click(screen.getByTestId("start-continue"));
    await waitFor(() => expect(openProject).toHaveBeenCalledWith("/Users/me/Documents/Coldwave/lantern-hall"));
    expect(asked).toHaveBeenCalledWith({ folder: "/Users/me/Documents/Coldwave/lantern-hall" });
    off();
    // The arrows change the game in front.
    fireEvent.keyDown(screen.getByTestId("start-landing"), { key: "ArrowRight" });
    expect(await screen.findByText("it opens at the start")).toBeTruthy();
    expect(screen.getByText("The game's files changed since")).toBeTruthy();
    expect(screen.getByText("2 project files")).toBeTruthy();
    expect(screen.getByText("game.toml, the one it opens · game3d.toml")).toBeTruthy();
    expect(screen.getByText(/^lift\.luau, yesterday at \d\d:\d\d$/)).toBeTruthy();
  });

  it("a game with no recorded run says so, and neither passes nor fails its test", async () => {
    const now = Date.now();
    recent = [{ path: "/Users/me/Documents/Coldwave/bare", name: "bare", openedAtMs: now - 60_000, branch: null }];
    const test = { passed: true, runs: 1, failed: 0, noReplay: 1, step: null, line: "", own: false };
    shelf = {
      "/Users/me/Documents/Coldwave/bare": {
        moment: {
          step: 12,
          scene: "room",
          seconds: 0.2,
          keptAtMs: now - 60_000,
          notes: { trial: 0, trialFile: null, test },
        },
        runSteps: null,
      },
    };
    render(<Landing />);
    expect(await screen.findByText("room · 0:00.2 · step 12")).toBeTruthy();
    expect(screen.getAllByText("No run recorded yet").length).toBeGreaterThan(0);
    expect(screen.queryByText("The run is the test, and it passes")).toBeNull();
    expect(screen.queryByText(/of \d+ tests? pass/)).toBeNull();
    expect(screen.queryByText("The run passes its test")).toBeNull();
  });

  it("paints whole before the engine answers: your games, their moments, the templates as last listed", async () => {
    const now = Date.now();
    recent = [
      {
        path: "/Users/me/Documents/Coldwave/lantern-hall",
        name: "lantern-hall",
        openedAtMs: now - 18 * 60_000,
        branch: null,
      },
    ];
    shelf = {
      "/Users/me/Documents/Coldwave/lantern-hall": {
        moment: { step: 384, scene: "room1", seconds: 6.4, keptAtMs: now - 18 * 60_000 },
        runSteps: 600,
      },
    };
    localStorage.setItem(
      "coldwave.start.kept",
      JSON.stringify({
        templates: [
          { name: "pong", about: null },
          { name: "platformer", about: null },
        ],
        pictures: { pong: "data:image/png;base64,kept-pong" },
      }),
    );
    let answer!: () => void;
    engineAnswers = new Promise((resolve) => (answer = resolve));
    render(<Landing />);
    expect(await screen.findByText("room1 · 0:06.4 · step 384")).toBeTruthy();
    const rows = within(screen.getByRole("listbox", { name: "Finished games to start from" })).getAllByRole("option");
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining("Cinder"),
      expect.stringContaining("Paddle game"),
    ]);
    expect(rows[1]!.querySelector("img")!.getAttribute("src")).toBe("data:image/png;base64,kept-pong");
    // The engine's revision is the engine's to say.
    expect(screen.queryByText(/^engine /)).toBeNull();
    answer();
    await waitFor(() => expect(useStart.getState().engine?.frost).toBe("/bin/frost"));
    // What it listed is kept for the next first paint.
    expect(JSON.parse(localStorage.getItem("coldwave.start.kept")!).templates).toHaveLength(2);
  });

  it("scrubs a card through the session it was left in, and a press opens it at that moment", async () => {
    recent = [{ path: "/Users/me/games/lantern-hall", name: "lantern-hall", openedAtMs: Date.now(), branch: null }];
    render(<Landing />);
    const card = await screen.findByRole("option", { name: "lantern-hall" });
    const scrub = within(card).getByTestId("start-scrub");
    expect(scrub).toHaveAttribute("data-game-picture", recent[0]!.path);
    expect(screen.getByTestId("start-stage")).toHaveAttribute("data-game-picture", recent[0]!.path);
    await waitFor(() => expect(useStart.getState().strips["/Users/me/games/lantern-hall"]?.pictures).toHaveLength(3));
    vi.spyOn(scrub, "getBoundingClientRect").mockReturnValue({ left: 100, width: 200 } as DOMRect);
    fireEvent.pointerMove(scrub, { clientX: 300 });
    expect(card.querySelector("img")!.getAttribute("src")).toBe("data:image/png;base64,run-540");
    // The game's time, not its step: the engine steps sixty times a second.
    expect(within(card).getByTestId("start-scrub-step")).toHaveTextContent("0:09.0");
    fireEvent.pointerMove(scrub, { clientX: 190 });
    expect(card.querySelector("img")!.getAttribute("src")).toBe("data:image/png;base64,run-300");
    const asked = vi.fn();
    const off = registerActions([{ id: "studio.game.openWhereLeft", title: "Left", run: ({ arg }) => asked(arg) }]);
    fireEvent.click(card);
    await waitFor(() => expect(openProject).toHaveBeenCalledWith("/Users/me/games/lantern-hall"));
    expect(asked).toHaveBeenCalledWith({ folder: "/Users/me/games/lantern-hall", step: 300 });
    off();
    fireEvent.pointerLeave(scrub);
    expect(within(card).queryByTestId("start-scrub-step")).toBeNull();
  });

  it("with no games, the first finished game with a run stands in front, named, and makes in the games folder", async () => {
    templates = ["platformer", "pong"];
    render(<Landing />);
    expect(await screen.findByText(/No games found in ~\/Documents\/Coldwave\./)).toBeTruthy();
    const name = (await screen.findByRole("textbox", { name: "The new game's name" })) as HTMLInputElement;
    // Pong records a run here, the platformer does not: the paddle game stands in front.
    await waitFor(() => expect(name.value).toBe("paddle-game"));
    expect(screen.getByRole("option", { name: /Paddle game/ }).getAttribute("aria-selected")).toBe("true");
    const playWhenOpened = vi.fn();
    const off = registerActions([
      { id: "studio.game.playWhenOpened", title: "Play", hidden: true, run: ({ arg }) => playWhenOpened(arg) },
    ]);
    fireEvent.click(screen.getByRole("button", { name: /Make it and play/ }));
    await waitFor(() => expect(createProject).toHaveBeenCalledWith("pong", "/Users/me/Documents/Coldwave/paddle-game"));
    await waitFor(() => expect(openProject).toHaveBeenCalledWith("/Users/me/Documents/Coldwave/paddle-game"));
    // "Make it and play": the editor is told, before it opens the game, to play it once it runs.
    expect(playWhenOpened).toHaveBeenCalledWith("/Users/me/Documents/Coldwave/paddle-game");
    expect(playWhenOpened.mock.invocationCallOrder[0]).toBeLessThan(openProject.mock.invocationCallOrder[0]!);
    off();
  });

  it("says the engine is making the game in front only for its own make, not while another game opens", async () => {
    templates = ["platformer", "pong"];
    render(<Landing />);
    await screen.findByRole("textbox", { name: "The new game's name" });
    const front = useStart.getState().naming!;
    const line = () => screen.queryByText("The engine is making it…");
    // A game on the shelf opening is the screen's one job: Make waits, and says nothing of making.
    act(() => useStart.setState({ busy: "/Users/me/Documents/Coldwave/other" }));
    expect(line()).toBeNull();
    expect(screen.getByRole("button", { name: /Make it and play/ }).hasAttribute("disabled")).toBe(true);
    act(() => useStart.setState({ busy: front.template }));
    expect(line()).not.toBeNull();
    act(() => useStart.setState({ busy: null }));
  });

  it("names the agent the person chose, the one a described game goes to, not the first one installed", async () => {
    agents = [
      { id: "claude", name: "Claude Code", installed: true },
      { id: "ask-stub", name: "Ask stub", installed: true },
      { id: "kiro", name: "Kiro", installed: false },
    ];
    const draft = useAgents.getState().draft;
    useAgents.setState({ draft: { ...draft, provider: "ask-stub", localProvider: "ask-stub", routeId: null } });
    render(<Landing />);
    await screen.findByRole("textbox", { name: "Say the game you want" });
    const row = screen.getByTestId("start-ask");
    await waitFor(() => expect(within(row).getByText("Ask stub")).toBeTruthy());
    expect(within(row).queryByText("Claude Code")).toBeNull();
    // Chosen elsewhere while the landing is up: the row follows.
    useAgents.setState({ draft: { ...draft, provider: "claude", localProvider: "claude", routeId: null } });
    await waitFor(() => expect(within(row).getByText("Claude Code")).toBeTruthy());
    // One that is not installed is not the one a message goes to: the first installed one is named.
    useAgents.setState({ draft: { ...draft, provider: "kiro", localProvider: "kiro", routeId: null } });
    await waitFor(() => expect(within(row).getByText("Claude Code")).toBeTruthy());
    useAgents.setState({ draft });
  });

  it("names the agent set up on this computer when the window has no game open to ask", async () => {
    noProject = true;
    agents = [{ id: "codex", name: "Codex", installed: true }];
    render(<Landing />);
    await screen.findByRole("textbox", { name: "Say the game you want" });
    const row = screen.getByTestId("start-ask");
    await waitFor(() => expect(within(row).getByText("Codex")).toBeTruthy());
    expect(within(row).queryByText(/No coding agent is set up/)).toBeNull();
    noProject = false;
  });

  it("names the agent the window's conversations have, though the landing's own list was read before it was set up", async () => {
    agents = [];
    const draft = useAgents.getState().draft;
    useAgents.setState({
      providers: [{ id: "ask-stub", name: "Ask stub", installed: true }] as never,
      draft: { ...draft, provider: "ask-stub", localProvider: "ask-stub", routeId: null },
    });
    render(<Landing />);
    await screen.findByRole("textbox", { name: "Say the game you want" });
    const row = screen.getByTestId("start-ask");
    await waitFor(() => expect(within(row).getByText("Ask stub")).toBeTruthy());
    expect(within(row).queryByTestId("start-no-agent")).toBeNull();
    useAgents.setState({ providers: [], draft });
  });

  it("a finished game picked on the right stands in front; a folder with files is refused by name", async () => {
    templates = ["platformer", "pong", "chess"];
    disk["/Users/me/Documents/Coldwave"] = ["cinder"];
    disk["/Users/me/Documents/Coldwave/cinder"] = ["game.toml"];
    recent = [{ path: "/Users/me/games/lantern-hall", name: "lantern-hall", openedAtMs: Date.now(), branch: null }];
    render(<Landing />);
    expect(offered(["arena", "blank", "chess", "pong", "platformer", "shooter"])).toEqual([
      "platformer",
      "arena",
      "shooter",
      "pong",
      "blank",
      "chess",
    ]);
    // One the editor has no words for is offered last, by the engine's line about it.
    const rows = within(await screen.findByRole("listbox", { name: "Finished games to start from" })).getAllByRole(
      "option",
    );
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining("Cinder"),
      expect.stringContaining("Paddle game"),
      expect.stringContaining("Chess: two kings and their armies."),
    ]);
    fireEvent.click(rows[0]!);
    const name = (await screen.findByRole("textbox", { name: "The new game's name" })) as HTMLInputElement;
    await waitFor(() => expect(name.value).toBe("cinder-2"));
    fireEvent.change(name, { target: { value: "cinder" } });
    fireEvent.click(screen.getByRole("button", { name: /Make it and play/ }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "There is already a folder named cinder with files in it.",
    );
    expect(createProject).not.toHaveBeenCalled();
  });

  it("says the engine is missing where Continue was, and in the dock", async () => {
    engine = { project: null, frost: null, frostProblem: "no frost", running: false, playing: false };
    recent = [{ path: "/Users/me/games/lantern-hall", name: "lantern-hall", openedAtMs: Date.now(), branch: null }];
    render(<Landing />);
    expect(await screen.findByText("No engine was found")).toBeTruthy();
    expect(screen.getByText("Engine not found")).toBeTruthy();
    expect(screen.queryByTestId("start-continue")).toBeNull();
  });

  it("takes the welcome slot and registers its actions", () => {
    const dispose = activate();
    expect(useWorkbenchSlots.getState().welcome).toBe(Landing);
    dispose();
    expect(useWorkbenchSlots.getState().welcome).not.toBe(Landing);
  });

  it("draws the templates' pictures only while no game is open: the engine's time is the game's", async () => {
    useProject.setState({ project: { root: "/games/open" } as never });
    await loadStart();
    await new Promise((r) => setTimeout(r, 20));
    expect(looked).toEqual([]);
    // Back on the start screen, they are drawn.
    useProject.setState({ project: null } as never);
    await loadStart();
    await waitFor(() => expect(looked).toEqual(["platformer", "pong"]));
  });

  it("offers a name the games folder does not hold yet", async () => {
    disk = { "/Users/me/Documents/Coldwave": ["paddle-game/", "paddle-game-2/", "notes.txt"] };
    await loadStart();
    await askName({ kind: "template", template: "pong" });
    expect(useStart.getState().naming).toMatchObject({ name: "paddle-game-3", folder: "/Users/me/Documents/Coldwave" });
    await askName({ kind: "new" });
    expect(useStart.getState().naming).toMatchObject({ kind: "new", template: "platformer", name: "my-game" });
    await askName({ kind: "prompt", prompt: "  A Paper-boat dodges rain! " });
    expect(useStart.getState().naming).toMatchObject({ name: "a-paper-boat", prompt: "A Paper-boat dodges rain!" });
    expect(freeName("pong", [])).toBe("pong");
    expect(freeName("pong", ["pong", "pong-3"])).toBe("pong-2");
  });

  it("the games folder comes from the Engine settings, with ~ as the home folder", async () => {
    useProject.setState({
      settings: { plugins: { "coldwave-engine": { gamesFolder: "/Volumes/work/games/" } } },
    } as never);
    await loadStart();
    await askName({ kind: "template", template: "pong" });
    expect(useStart.getState().naming?.folder).toBe("/Volumes/work/games");
    expect(await createNamed()).toBe(true);
    expect(createProject).toHaveBeenCalledWith("pong", "/Volumes/work/games/paddle-game");
    useProject.setState({ settings: null } as never);
  });

  it("a template card creates from its own id", async () => {
    await loadStart();
    expect(await newGame("platformer")).toBe(true);
    expect(createProject).toHaveBeenCalledWith("platformer", "/games/boat");
  });

  it("does nothing when the folder chooser is cancelled", async () => {
    choosePath.mockResolvedValue(null);
    await loadStart();
    expect(await newGame()).toBe(false);
    expect(createProject).not.toHaveBeenCalled();
    expect(openProject).not.toHaveBeenCalled();
    expect(useStart.getState().error).toBeNull();
  });

  it("the pill picks the template a described game starts from, and the task names its files", async () => {
    const run = vi.fn();
    const dispose = registerActions([{ id: "agents.newTaskWithContext", title: "Task", run: ({ arg }) => run(arg) }]);
    await loadStart();
    expect(baseTemplate(useStart.getState())).toBe("platformer");
    setBaseTemplate("pong");
    expect(baseTemplate(useStart.getState())).toBe("pong");
    expect(await makeFromPrompt("first to three wins")).toBe(true);
    expect(createProject).toHaveBeenCalledWith("pong", "/games/boat");
    expect(run).toHaveBeenCalledWith({ text: agentTask("first to three wins", MADE.pong!), freshDraft: true });
    expect(agentTask("x", MADE.pong!)).toMatch(/game\.toml.*court\.toml.*pong\.luau[\s\S]*\n\nx$/);
    // A game whose project file names no scene or script still gets a task, without file names.
    expect(agentTask("x", { scene: null, script: null })).toMatch(/described below\. Keep[\s\S]*\n\nx$/);
    // A pick the backend no longer ships falls back to the first template.
    expect(baseTemplate({ templates: ["platformer"], base: "pong" })).toBe("platformer");
    dispose();
  });

  it("a button pressed before the templates arrive waits for them", async () => {
    const pending = loadStart();
    expect(useStart.getState().loaded).toBe(false);
    expect(await newGame()).toBe(true);
    expect(createProject).toHaveBeenCalledWith("platformer", "/games/boat");
    expect(useStart.getState().error).toBeNull();
    await pending;
  });

  it("opens a game made from inside another in this window, its work saved first, never asking where", async () => {
    const order: string[] = [];
    const opened = vi.fn();
    const dispose = registerActions([
      { id: "file.save", title: "Save All", run: () => void order.push("save") },
      {
        id: "file.openProjectPath",
        title: "Open Project Path",
        run: ({ arg }) => {
          order.push("open");
          opened(arg);
        },
      },
    ]);
    useProject.setState({ project: { root: "/games/older", name: "older", trusted: true } } as never);
    await loadStart();
    expect(await newGame("platformer")).toBe(true);
    expect(order).toEqual(["save", "open"]);
    // The object form opens here; the bare path would ask "Attach / New Tab / New Window / This Window".
    expect(opened).toHaveBeenCalledWith({ path: "/games/boat", newWindow: false });
    expect(openProject).not.toHaveBeenCalled();
    useProject.setState({ project: null } as never);
    dispose();
  });

  it("trusts the folder the engine just made the game in, before opening it", async () => {
    await loadStart();
    expect(await newGame("platformer")).toBe(true);
    expect(trustSet).toHaveBeenCalledWith("/games/boat", true, false);
    expect(trustSet.mock.invocationCallOrder[0]).toBeLessThan(openProject.mock.invocationCallOrder[0]!);
    // A folder with files in it is refused by the engine's door: nothing is trusted.
    trustSet.mockClear();
    createProject.mockResolvedValue({ status: "error", error: { kind: "alreadyExists", message: EXISTS, data: null } });
    expect(await newGame("platformer")).toBe(false);
    expect(trustSet).not.toHaveBeenCalled();
  });

  it("starts an empty game from the empty template and never offers it as a finished game", async () => {
    templates = ["platformer", "pong", "blank"];
    const { loadStart, useStart, baseTemplate } = await import("./model");
    await loadStart();
    const state = useStart.getState();
    expect(state.templates).toEqual(["platformer", "pong"]);
    expect(state.empty).toBe(true);
    expect(baseTemplate(state)).toBe("platformer");
  });

  it("suggests a card's title as the name, and asks over an open project in a dialog", async () => {
    await loadStart();
    await askName({ kind: "template", template: "platformer" });
    expect(useStart.getState().naming).toMatchObject({ template: "platformer", name: "cinder" });
    disk["/Users/me/Documents/Coldwave"] = ["cinder"];
    _resetStartForTests();
    await loadStart();
    // Asked over a game that is open: the name is asked in a dialog over it.
    useProject.setState({ project: { root: "/games/open" } as never });
    await askName({ kind: "template", template: "platformer" });
    expect(useStart.getState().naming?.name).toBe("cinder-2");

    render(<NameDialog />);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toContainElement(screen.getByRole("textbox"));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("does not ask for a new game's name over a project put back when the app is loaded again", async () => {
    // The page is loaded again with a game open: the landing stands for a moment while the
    // project is put back. It knows the finished games as last listed before it knows your
    // games, so for that moment Cinder is in front, and a finished game in front waits for a name.
    recent = [{ path: "/Users/me/Documents/Coldwave/ballast", name: "ballast", openedAtMs: Date.now(), branch: null }];
    localStorage.setItem(
      "coldwave.start.kept",
      JSON.stringify({ templates: [{ name: "platformer", about: null }], pictures: {} }),
    );
    const landing = render(<Landing />);
    render(<NameDialog />);
    // The project is back and the landing goes, before the engine has answered the landing.
    useProject.setState({ project: { root: "/Users/me/Documents/Coldwave/ballast" } as never });
    landing.unmount();
    await waitFor(() => expect(useStart.getState().engine).not.toBeNull());
    await new Promise((done) => setTimeout(done, 20));
    expect(useStart.getState().naming).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a name waiting on the landing goes with the landing: no dialog over the project opened from it", async () => {
    // No games yet: Cinder stands in front with its name in the field.
    const landing = render(<Landing />);
    render(<NameDialog />);
    await waitFor(() => expect(useStart.getState().naming).toMatchObject({ template: "platformer", name: "cinder" }));
    // Another project is opened (a folder, a recent one): the question was the landing's.
    useProject.setState({ project: { root: "/games/open" } as never });
    landing.unmount();
    await waitFor(() => expect(useStart.getState().naming).toBeNull());
    expect(screen.queryByRole("dialog")).toBeNull();
    // Asked over the open project, it is still a dialog.
    await askName({ kind: "new" });
    expect(await screen.findByRole("dialog")).toContainElement(screen.getByRole("textbox"));
  });

  it("names the finished game in front only: one that stood there for a moment is not asked about", async () => {
    // Your games arrive after the finished games as last listed: the game you left is in front then.
    recent = [{ path: "/Users/me/Documents/Coldwave/ballast", name: "ballast", openedAtMs: Date.now(), branch: null }];
    localStorage.setItem(
      "coldwave.start.kept",
      JSON.stringify({ templates: [{ name: "platformer", about: null }], pictures: {} }),
    );
    render(<Landing />);
    await waitFor(() => expect(useStart.getState().engine).not.toBeNull());
    await new Promise((done) => setTimeout(done, 20));
    expect(useStart.getState().naming).toBeNull();
  });

  it("without the Agents view the game still opens and the task is shown in a notification", async () => {
    await loadStart();
    expect(await makeFromPrompt("a maze")).toBe(true);
    expect(openProject).toHaveBeenCalledWith("/games/boat");
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ level: "warning", body: agentTask("a maze", MADE.platformer!) }),
    );
  });

  it("an empty prompt makes nothing", async () => {
    await loadStart();
    expect(await makeFromPrompt("   ")).toBe(false);
    expect(choosePath).not.toHaveBeenCalled();
  });
});

describe("helpers", () => {
  it("tildify replaces only a whole home prefix", () => {
    expect(tildify("/Users/me/games/a", "/Users/me")).toBe("~/games/a");
    expect(tildify("/Users/meow/a", "/Users/me")).toBe("/Users/meow/a");
    expect(tildify("/x", null)).toBe("/x");
  });

  it("openedLabel counts calendar days", () => {
    const now = new Date(2026, 10, 23, 9, 0).getTime();
    expect(openedLabel(null, now)).toBeNull();
    expect(openedLabel(new Date(2026, 10, 23, 0, 5).getTime(), now)).toBe("today");
    expect(openedLabel(new Date(2026, 10, 22, 23, 55).getTime(), now)).toBe("yesterday");
    expect(openedLabel(new Date(2026, 10, 20, 12, 0).getTime(), now)).toBe("3 days ago");
  });
});
