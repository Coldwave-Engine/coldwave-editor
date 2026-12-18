import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const trustSet = vi.fn(async (_path: string, _trusted: boolean, _folder: boolean) => ({ status: "ok", data: null }));
let decided = false;
/** The folders on disk: a path's files and folders, and game.toml's text. */
const disk: Record<string, { name: string; kind: "file" | "dir" }[]> = {
  "/Users/me/Downloads/boss-rush": [
    { name: "game.toml", kind: "file" },
    { name: "main.luau", kind: "file" },
    { name: "scripts", kind: "dir" },
    { name: ".git", kind: "dir" },
  ],
  // A game whose only project file is game3d.toml, and a folder of notes with a settings .toml.
  "/Users/me/Downloads/yard3d": [
    { name: "game3d.toml", kind: "file" },
    { name: "yard.luau", kind: "file" },
  ],
  "/Users/me/Downloads/notes": [{ name: "tuning.toml", kind: "file" }],
  // Folders whose game is a level down: one, several, and one written with the platform's separator.
  "/Users/me/Documents/coldwave-world": [
    { name: "harbor", kind: "dir" },
    { name: ".git", kind: "dir" },
  ],
  "/Users/me/Documents/games": [
    { name: "arena", kind: "dir" },
    { name: "harbor", kind: "dir" },
  ],
  "C:\\Users\\me\\coldwave-world": [{ name: "harbor", kind: "dir" }],
  "/Users/me/Downloads/boss-rush/scripts": ["boss.luau", "arena.luau", "hud.luau", "waves.luau", "sound.luau"].map(
    (name) => ({ name, kind: "file" as const }),
  ),
};
const tomls: Record<string, string> = {
  "/Users/me/Downloads/boss-rush/game.toml":
    'name = "Boss Rush"\nscene = "a.toml"\nscripts = ["main.luau"]\nlibraries = ["scripts/boss.luau", "scripts/arena.luau", "scripts/hud.luau", "scripts/waves.luau", "scripts/sound.luau"]\nscenes = ["a.toml", "b.toml", "c.toml"]\n',
  "/Users/me/Downloads/yard3d/game3d.toml": 'scene = "yard.toml"\nscripts = ["yard.luau"]\n',
  "/Users/me/Downloads/notes/tuning.toml": "speed = 3\n",
};

const projects: Record<string, { file: string; space: string; scenes: number }[]> = {
  "/Users/me/Downloads/boss-rush": [{ file: "game.toml", space: "2d", scenes: 3 }],
  "/Users/me/Downloads/yard3d": [{ file: "game3d.toml", space: "3d", scenes: 1 }],
  "/Users/me/Documents/coldwave-world/harbor": [{ file: "harbor.toml", space: "3d", scenes: 1 }],
  "/Users/me/Documents/games/arena": [{ file: "game.toml", space: "2d", scenes: 1 }],
  "/Users/me/Documents/games/harbor": [{ file: "harbor.toml", space: "3d", scenes: 1 }],
  "C:\\Users\\me\\coldwave-world\\harbor": [{ file: "harbor.toml", space: "3d", scenes: 1 }],
};
/** The host joins a folder's entries with the platform's own separator. */
const joined = (path: string, name: string) => (path.includes("\\") ? `${path}\\${name}` : `${path}/${name}`);
const executeAction = vi.fn(async (_id: string, _arg?: unknown) => undefined);
vi.mock("@/platform/actions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/platform/actions")>()),
  executeAction: (id: string, arg?: unknown) => executeAction(id, arg),
}));

vi.mock("@/platform/ipc", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/platform/ipc")>();
  return {
    ...real,
    isTauri: () => true,
    commands: {
      ...real.commands,
      projectTrustStatus: async (path: string) => ({ status: "ok", data: { root: path, trusted: false, decided } }),
      projectTrustSet: (path: string, trusted: boolean, folder: boolean) => trustSet(path, trusted, folder),
      projectCurrent: async () => null,
      fsReadText: async (path: string) =>
        path in tomls
          ? { status: "ok", data: tomls[path] }
          : { status: "error", error: { kind: "notFound", message: "not found", detail: null } },
      // The engine's list of a folder's project files, as engine_project_files gives it.
      engineProjectFiles: async (path: string) => ({
        status: "ok",
        data: {
          files: projects[path] ?? [],
          open: projects[path]?.[0]?.file ?? null,
          below: [],
        },
      }),
      fsReadDir: async (path: string) => ({
        status: "ok",
        data: (disk[path] ?? []).map((e) => ({
          ...e,
          path: joined(path, e.name),
          size: 0,
          mtimeMs: null,
          ignored: false,
        })),
      }),
    },
  };
});

const { askToRun, TrustQuestion } = await import("./Trust");
const { useStart } = await import("./model");
const { GamesBelow, GamesWithin } = await import("./GamesBelow");
const { useBelow } = await import("./below");

beforeEach(() => {
  decided = false;
  trustSet.mockClear();
  executeAction.mockClear();
  useStart.setState({ home: "/Users/me", error: null });
  useBelow.setState({ note: null, choice: null, none: null });
});
afterEach(cleanup);

/** Asks about boss-rush and waits for the question to show. */
async function ask() {
  render(<TrustQuestion />);
  let answer!: Promise<boolean>;
  act(() => {
    answer = askToRun("/Users/me/Downloads/boss-rush", "current");
  });
  await screen.findByRole("dialog", { name: "May boss-rush run?" });
  return { answer };
}

describe("the trust question", () => {
  it("says what the files say: the folder, the scripts its project names (the first first), its scenes", async () => {
    const { answer } = await ask();
    const dialog = screen.getByTestId("start-trust");
    expect(dialog.textContent).toContain("Open boss-rush and let it run?");
    expect(dialog.textContent).toContain("~/Downloads/boss-rush");
    expect(dialog.textContent).toContain("main.luau, arena.luau and 4 more");
    expect(dialog.textContent).toContain("3, from game.toml");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(await answer).toBe(false);
  });

  it("opens with only its files read on Enter, and keeps that answer for the folder", async () => {
    const { answer } = await ask();
    fireEvent.keyDown(window, { key: "Enter" });
    expect(await answer).toBe(true);
    expect(trustSet).toHaveBeenCalledWith("/Users/me/Downloads/boss-rush", false, false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens and runs on ⌘⏎", async () => {
    const { answer } = await ask();
    fireEvent.keyDown(window, { key: "Enter", metaKey: true });
    expect(await answer).toBe(true);
    expect(trustSet).toHaveBeenCalledWith("/Users/me/Downloads/boss-rush", true, false);
  });

  it("opens nothing on Escape or the close button, and keeps no answer", async () => {
    let { answer } = await ask();
    fireEvent.click(screen.getByRole("button", { name: "Close: opens nothing" }));
    expect(await answer).toBe(false);
    cleanup();
    ({ answer } = await ask());
    fireEvent.keyDown(window, { key: "Escape" });
    expect(await answer).toBe(false);
    expect(trustSet).not.toHaveBeenCalled();
  });

  it("is not asked again once answered, nor of a folder that is not a game", async () => {
    decided = true;
    expect(await askToRun("/Users/me/Downloads/boss-rush", "current")).toBe(true);
    decided = false;
    expect(await askToRun("/Users/me/Downloads/notes", "current")).toBe(false);
    // Not a grey line: what to do with it, over the screen.
    expect(useBelow.getState().none?.root).toBe("/Users/me/Downloads/notes");
    expect(useStart.getState().error).toBeNull();
    expect(trustSet).not.toHaveBeenCalled();
  });

  it("asks of a folder whose only project file is not game.toml, and names that file", async () => {
    render(<TrustQuestion />);
    let answer!: Promise<boolean>;
    act(() => {
      answer = askToRun("/Users/me/Downloads/yard3d", "current");
    });
    const dialog = await screen.findByRole("dialog", { name: "May yard3d run?" });
    expect(dialog.textContent).toContain("1, from game3d.toml");
    expect(dialog.textContent).toContain("yard.luau");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(await answer).toBe(false);
  });
});

describe("a folder whose game is inside it", () => {
  it("opens the one game a level down, and says so in one line", async () => {
    // Answered for before as a folder: its game is inside all the same.
    decided = true;
    render(<GamesBelow />);
    expect(await askToRun("/Users/me/Documents/coldwave-world", "current")).toBe(false);
    expect(useStart.getState().error).toBeNull();
    expect((await screen.findByTestId("start-below")).textContent).toBe("Opened harbor/harbor.toml");
    await vi.waitFor(() =>
      expect(executeAction).toHaveBeenCalledWith("file.openProjectPath", "/Users/me/Documents/coldwave-world/harbor"),
    );
    expect(trustSet).not.toHaveBeenCalled();
  });

  it("offers each of several games inside, and opens the one chosen", async () => {
    render(<GamesWithin />);
    expect(await askToRun("/Users/me/Documents/games", "current")).toBe(false);
    const dialog = await screen.findByRole("dialog", { name: "Which game in ~/Documents/games?" });
    const games = [...dialog.querySelectorAll("[data-game]")].map((g) => g.getAttribute("data-game"));
    expect(games).toEqual(["arena/game.toml", "harbor/harbor.toml"]);
    expect(executeAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("option", { name: /arena\/game.toml/ }));
    await vi.waitFor(() =>
      expect(executeAction).toHaveBeenCalledWith("file.openProjectPath", "/Users/me/Documents/games/arena"),
    );
    expect(useBelow.getState().note).toBe("Opened arena/game.toml");
  });

  it("opens the path the host gave, with the platform's separator, never one joined here", async () => {
    expect(await askToRun("C:\\Users\\me\\coldwave-world", "current")).toBe(false);
    await vi.waitFor(() =>
      expect(executeAction).toHaveBeenCalledWith("file.openProjectPath", "C:\\Users\\me\\coldwave-world\\harbor"),
    );
  });

  it("with none inside says what to do, as buttons", async () => {
    render(<GamesWithin />);
    expect(await askToRun("/Users/me/Downloads/notes", "current")).toBe(false);
    await screen.findByRole("dialog", { name: "There is no game in ~/Downloads/notes" });
    fireEvent.click(screen.getByRole("button", { name: "Make a game here" }));
    expect(executeAction).toHaveBeenCalledWith("start.makeHere", "/Users/me/Downloads/notes");
    expect(useStart.getState().error).toBeNull();
  });
});
