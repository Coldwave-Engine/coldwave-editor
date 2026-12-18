import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({
  test: null as unknown,
  calls: [] as string[],
  refuse: null as string | null,
  saved: null as ((e: { type: string; path: string }) => void) | null,
  changed: null as ((e: { created: string[]; modified: string[]; removed: string[] }) => void) | null,
}));

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
// The test after a change runs as the palette's action does.
vi.mock("@/platform/actions", () => ({
  executeAction: async (id: string) => {
    if (id === "studio.game.test") await (await import("./gameTest")).testGame();
  },
}));
vi.mock("@/editor/api", () => ({
  onEditorEvent: (listener: typeof engine.saved) => {
    engine.saved = listener;
    return () => (engine.saved = null);
  },
}));
vi.mock("@/editor/lsp/diagnostics", async () => {
  const { publishLocalDiagnostics } = await import("@/platform/localDiagnostics");
  return { setFileDiagnostics: publishLocalDiagnostics };
});
vi.mock("@/platform/ipc", () => ({
  commands: {
    engineTest: (_frost: string | null, accept: string | null) => {
      engine.calls.push(accept === null ? "test" : `accept ${accept}`);
      return engine.refuse ? Promise.reject(new Error(engine.refuse)) : Promise.resolve(engine.test);
    },
  },
  isTauri: () => true,
  onIdeEvent: (_type: string, listener: typeof engine.changed) => {
    engine.changed = listener;
    return () => (engine.changed = null);
  },
  call: <T>(result: Promise<T>) => result,
}));

import { onLocalDiagnostics } from "@/platform/localDiagnostics";
import { AUTO_TEST_MS, installGameTest, testFinding, testGame, testPlace, useGameTest } from "./gameTest";
import { resetStudio, useStudio } from "./store";

const PROJECT = "/games/hero/game.toml";
const failed = {
  passed: false,
  runs: 1,
  failed: 1,
  run: "game.toml",
  own: true,
  line: "hero.Hero.vx is 90.0 and was 100.0",
  said: "at step 109 hero.Hero.vx is 90.0 and was 100.0; last written by script main.luau:486 in step.",
  step: 109,
  problem: {
    file: "/games/hero/main.luau",
    line: 485,
    code: null,
    error: true,
    message: "The test fails at step 109: hero.Hero.vx is 90.0 and was 100.0",
    entity: null,
  },
};
const published: Record<string, { line: number; message: string }[]> = {};
let off: () => void;
let remove: () => void;

beforeEach(() => {
  resetStudio();
  for (const path of Object.keys(published)) delete published[path];
  Object.assign(engine, { test: failed, calls: [], refuse: null });
  off = onLocalDiagnostics((path, producer, items) => {
    expect(producer).toBe("test");
    published[path] = items.map((d) => ({ line: d.range.start.line, message: d.message }));
  });
  remove = installGameTest();
  useStudio.setState({ phase: "ready", project: PROJECT });
});

afterEach(() => {
  remove();
  off();
});

const passed = {
  passed: true,
  runs: 1,
  failed: 0,
  run: "game.toml",
  own: true,
  line: "3509 steps",
  said: "3509 steps",
  step: null,
  problem: null,
};

describe("the game's test", () => {
  it("shows a failure as one row at the line that wrote the value, and says where that is", async () => {
    await testGame();
    expect(published).toEqual({
      "/games/hero/main.luau": [
        { line: 485, message: "The test fails at step 109: hero.Hero.vx is 90.0 and was 100.0" },
      ],
    });
    expect(useGameTest.getState()).toMatchObject({ running: false, result: { passed: false, step: 109 } });
    expect(testPlace()).toEqual({ file: "/games/hero/main.luau", line: 485 });
  });

  it("takes the row away when the test passes, and when a file of the game changes", async () => {
    await testGame();
    engine.saved?.({ type: "docSaved", path: "/elsewhere/notes.md" });
    // What the editor keeps beside the game is not the game.
    engine.changed?.({ created: [], modified: [], removed: ["/games/hero/.coldwave/changelists.json.tmp"] });
    // Nor is what an export wrote into its folder: a copy of the game.
    engine.changed?.({ created: ["/games/hero/export/web/game/main.luau"], modified: [], removed: [] });
    expect(useGameTest.getState().result).not.toBeNull();
    engine.saved?.({ type: "docSaved", path: "/games/hero/main.luau" });
    expect(useGameTest.getState().result).toBeNull();
    expect(published["/games/hero/main.luau"]).toEqual([]);

    await testGame();
    engine.test = passed;
    await testGame();
    expect(published["/games/hero/main.luau"]).toEqual([]);
    expect(useGameTest.getState().result?.passed).toBe(true);
    expect(testPlace()).toBeNull();
  });

  it("tests the run by itself when the game is up, and once its files are quiet after changes", async () => {
    remove();
    vi.useFakeTimers();
    try {
      useStudio.setState({ phase: "starting" });
      remove = installGameTest();
      useStudio.setState({ phase: "ready" });
      await vi.advanceTimersByTimeAsync(AUTO_TEST_MS);
      expect(engine.calls).toEqual(["test"]);
      // Two saves close together are one test, after the last.
      engine.saved?.({ type: "docSaved", path: "/games/hero/main.luau" });
      await vi.advanceTimersByTimeAsync(AUTO_TEST_MS / 2);
      engine.saved?.({ type: "docSaved", path: "/games/hero/main.luau" });
      await vi.advanceTimersByTimeAsync(AUTO_TEST_MS - 1);
      expect(engine.calls).toEqual(["test"]);
      await vi.advanceTimersByTimeAsync(1);
      expect(engine.calls).toEqual(["test", "test"]);
      expect(useGameTest.getState().result?.step).toBe(109);
      // Not while the game is not up.
      useStudio.setState({ phase: "starting" });
      engine.saved?.({ type: "docSaved", path: "/games/hero/main.luau" });
      await vi.advanceTimersByTimeAsync(AUTO_TEST_MS);
      expect(engine.calls).toEqual(["test", "test"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops an answer that a change to the game made old while it was on its way", async () => {
    const going = testGame();
    engine.saved?.({ type: "docSaved", path: "/games/hero/main.luau" });
    await going;
    expect(useGameTest.getState()).toEqual({ running: false, result: null, failure: null, picked: null });
    expect(published).toEqual({});
  });

  it("accepts with a write, and the project file it wrote does not make the answer old", async () => {
    await testGame();
    engine.test = passed;
    const accepting = testGame("game.toml");
    // The engine writes while it runs: word of that can come before its answer.
    engine.changed?.({ created: [PROJECT], modified: [], removed: [] });
    await accepting;
    expect(engine.calls).toEqual(["test", "accept game.toml"]);
    // The engine wrote the project file: that is this answer, not a change after it.
    engine.changed?.({ created: [], modified: [PROJECT], removed: [] });
    expect(useGameTest.getState().result?.passed).toBe(true);
    // A script changed with it is another matter.
    engine.changed?.({ created: [], modified: [PROJECT, "/games/hero/main.luau"], removed: [] });
    expect(useGameTest.getState().result).toBeNull();
  });

  it("keeps the Accept's answer when the engine writes the run's pictures while it runs (the real watcher's word)", async () => {
    engine.test = { ...passed, accepted: { run: "game.toml", shots: 2 } };
    const accepting = testGame("game.toml");
    // `frost check --write-shots` writes the run's pictures beside its file before the test is run again.
    engine.changed?.({
      created: [],
      modified: ["/games/hero/shots/title.png", "/games/hero/shots/end.png"],
      removed: [],
    });
    await accepting;
    expect(useGameTest.getState().result?.accepted).toEqual({ run: "game.toml", shots: 2 });
    // Word of them after the answer is the same writing.
    engine.changed?.({ created: [], modified: ["/games/hero/shots/title.png"], removed: [] });
    expect(useGameTest.getState().result?.accepted).toEqual({ run: "game.toml", shots: 2 });
    // A picture of another run's, or the art, is a change to the game.
    engine.changed?.({ created: [], modified: ["/games/hero/art/hero.png"], removed: [] });
    expect(useGameTest.getState().result).toBeNull();
  });

  it("holds the trial while an Accept writes, as for a test the person saves", async () => {
    const { writtenForThePerson } = await import("./forThePerson");
    let answer: (test: unknown) => void = () => {};
    engine.test = new Promise((resolve) => (answer = resolve));
    const accepting = testGame("game.toml");
    let waited = false;
    const trial = writtenForThePerson().then(() => (waited = true));
    await Promise.resolve();
    expect(waited).toBe(false);
    answer(passed);
    await accepting;
    await trial;
    expect(waited).toBe(true);
  });

  it("says why when the test could not be run", async () => {
    engine.refuse = "The engine tool did not test the game.";
    await testGame();
    expect(useGameTest.getState()).toEqual({
      running: false,
      result: null,
      failure: "The engine tool did not test the game.",
      picked: null,
    });
    engine.saved?.({ type: "docSaved", path: "/games/hero/main.luau" });
    expect(useGameTest.getState().failure).toBeNull();
  });

  it("reads the value a failure names, in the engine's words, and nothing else as one", () => {
    expect(testFinding("hero.Hero.vx is 90.0 and was 100.00001 (3 more values differ there)")).toEqual({
      thing: "hero",
      component: "Hero",
      field: "vx",
      now: "90.0",
      was: "100.00001",
    });
    expect(testFinding("ball_2.Transform.x is 131.5 and was 131.0")).toMatchObject({ thing: "ball_2", field: "x" });
    expect(testFinding("the thing coin (e9.0) is there and was not")).toBeNull();
    expect(testFinding("step 2124 has world checksum 0a1b, and `replay` says 5361")).toBeNull();
  });
});
