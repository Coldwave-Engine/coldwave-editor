import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  files: {} as Record<string, string>,
  own: false,
  reload: vi.fn(),
  reset: vi.fn(),
  test: vi.fn(),
}));
vi.mock("@/editor/api", () => ({ onEditorEvent: () => () => {} }));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  call: (p: unknown) => p,
  onIdeEvent: () => () => {},
  commands: {
    fsReadText: (path: string) =>
      path in mocks.files ? Promise.resolve(mocks.files[path]) : Promise.reject(new Error("no such file")),
    engineCopyTest: mocks.test,
  },
}));
vi.mock("./tweaks", () => ({ isOwnContent: async () => mocks.own }));
vi.mock("./pause", async () => {
  const { create } = await import("zustand");
  return { go: vi.fn(), playsOn: () => false, readPause: vi.fn(), usePause: create(() => ({ pause: null })) };
});
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  return {
    useStudio: create(() => ({})),
    answered: vi.fn(),
    play: vi.fn(),
    refreshGame: vi.fn(),
    reloadScript: mocks.reload,
    resetGame: mocks.reset,
    startGame: vi.fn(),
  };
});
vi.mock("./copies", async () => {
  const { create } = await import("zustand");
  return { useCopies: create(() => ({ copies: [], busy: null, said: {}, landing: 0 })) };
});
import { useCopies } from "./copies";
import { useGameSaves } from "./gameSaves";
import { fileRemoved, fileSaved, resetReloadOnSave } from "./reload";
import { useStudio } from "./store";
import { compareHands, currentTwoHands, useTwoHands } from "./twoHands";

const folder = "/games/first";
beforeEach(() => {
  vi.clearAllMocks();
  resetReloadOnSave();
  mocks.own = false;
  mocks.files = { [`${folder}/demo.luau`]: "jump_speed = 620", [`${folder}/demo.toml`]: "x = 1" };
  mocks.reload.mockResolvedValue({ ok: true });
  useGameSaves.setState({ changes: 0 });
  useStudio.setState({
    phase: "ready",
    project: `${folder}/game.toml`,
    info: { scripts: ["demo.luau"] },
    scene: "demo.toml",
    problemAt: null,
  } as never);
  useCopies.setState({
    copies: [
      { copy: "lip", who: "Ana" },
      { copy: "thud", who: "Bo" },
    ],
    busy: null,
    landing: 0,
  } as never);
  useTwoHands.setState({ result: null, busy: false, error: null, held: false });
  mocks.test.mockImplementation(async (_copy: string, _says: string[], withCopies: string[]) =>
    withCopies.length
      ? { passes: false, differs: { step: 76 }, line: "... vy is 586.0 and was 590.0" }
      : { passes: true },
  );
});

it("counts a script saved with another text once, however often the save is reported", async () => {
  // The game started from these files (reload.ts reads them once): the same text again is no change.
  await new Promise((done) => setTimeout(done));
  await fileSaved(`${folder}/demo.luau`);
  expect(useGameSaves.getState().changes).toBe(0);
  mocks.files[`${folder}/demo.luau`] = "jump_speed = 300";
  await Promise.all([fileSaved(`${folder}/demo.luau`), fileSaved(`${folder}/demo.luau`)]);
  await fileSaved(`${folder}/demo.luau`);
  expect(useGameSaves.getState().changes).toBe(1);
});
it("counts a scene written by the person's own Inspector edit, which loads nothing again", async () => {
  await fileSaved(`${folder}/demo.toml`);
  const before = useGameSaves.getState().changes;
  mocks.reset.mockClear();
  mocks.own = true;
  mocks.files[`${folder}/demo.toml`] = "x = 2";
  await fileSaved(`${folder}/demo.toml`);
  expect(useGameSaves.getState().changes).toBe(before + 1);
  expect(mocks.reset).not.toHaveBeenCalled();
});
it("counts a file of the game that is gone, and no file that is not the game's", async () => {
  await fileSaved(`${folder}/notes.md`);
  await fileSaved(`${folder}/.frost/copies/lip/demo.luau`);
  expect(useGameSaves.getState().changes).toBe(0);
  delete mocks.files[`${folder}/demo.luau`];
  await fileRemoved(`${folder}/demo.luau`);
  expect(useGameSaves.getState().changes).toBe(1);
});
it("makes the two hands' evidence stale when the game is edited by hand, with no landing and no copy moved", async () => {
  await compareHands("lip", "thud");
  expect(currentTwoHands()?.together?.passes).toBe(false);
  // `jump_speed = 620` to `300` in the game's own demo.luau.
  mocks.files[`${folder}/demo.luau`] = "jump_speed = 300";
  await fileSaved(`${folder}/demo.luau`);
  expect(currentTwoHands()).toBeNull();
  expect(useTwoHands.getState()).toMatchObject({ result: null, held: false });
});
