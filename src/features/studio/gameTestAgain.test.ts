import { afterEach, beforeEach, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({ answers: [] as ((said: unknown) => void)[], calls: 0 }));

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("@/platform/actions", () => ({ executeAction: async () => {} }));
vi.mock("@/editor/api", () => ({ onEditorEvent: () => () => {} }));
vi.mock("@/editor/lsp/diagnostics", () => ({ setFileDiagnostics: () => {} }));
vi.mock("@/platform/ipc", () => ({
  commands: {
    engineTest: () => {
      engine.calls += 1;
      return new Promise((answer) => engine.answers.push(answer));
    },
  },
  isTauri: () => true,
  onIdeEvent: () => () => {},
  call: <T>(result: Promise<T>) => result,
}));

import { installGameTest, testGame, useGameTest } from "./gameTest";
import { resetStudio, useStudio } from "./store";

const said = (passed: boolean, step: number | null) => ({
  passed,
  runs: 1,
  failed: passed ? 0 : 1,
  run: "game.toml",
  own: true,
  line: passed ? "120 steps" : "player.x is 131.5 and was 131.0",
  said: passed ? "120 steps" : "at step 80: player.x is 131.5 and was 131.0",
  step,
  problem: null,
});

let remove: () => void;
beforeEach(() => {
  resetStudio();
  Object.assign(engine, { answers: [], calls: 0 });
  remove = installGameTest();
  useStudio.setState({ phase: "ready", project: "/games/hero/game.toml" });
});
afterEach(() => remove());

it("a test asked for while one runs is run again once that one answers: the files changed meanwhile are tested", async () => {
  const first = testGame();
  // The files change while the first run is on its way: the test is asked for again.
  await testGame();
  expect(engine.calls).toBe(1);
  engine.answers[0]!(said(true, null));
  await first;
  // The first answer is of the files before the change; the game is tested once more.
  await vi.waitFor(() => expect(engine.calls).toBe(2));
  engine.answers[1]!(said(false, 80));
  await vi.waitFor(() => expect(useGameTest.getState().result).toMatchObject({ passed: false, step: 80 }));
  expect(engine.calls).toBe(2);
});
