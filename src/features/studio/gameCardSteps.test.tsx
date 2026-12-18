// @vitest-environment jsdom
/**
 * The game's card while the game plays: a step draws nothing of it (the steps are followed
 * outside its drawing, and a read again of what the game says that differs only in its step is
 * the answer held); a read that says something new draws it.
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/platform/actions", () => ({ executeAction: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: vi.fn(async () => null) }));
const drawn = vi.hoisted(() => ({ card: 0 }));
// The card draws Fusion's scripts at its end each time it is drawn.
vi.mock("./FusionRoute", () => ({
  FusionScripts: () => {
    drawn.card++;
    return null;
  },
}));
vi.mock("./gameSaid", async (real) => ({
  ...(await real<typeof import("./gameSaid")>()),
  readGame: vi.fn(async () => undefined),
  readTables: vi.fn(async () => undefined),
}));

import { GameCard } from "./GameCard";
import { useGame, type GameSaid } from "./gameSaid";
import { useStudio } from "./store";

afterEach(cleanup);

const said = (step: number, players = 1): GameSaid => ({
  step,
  scenes: ["level.toml"],
  scripts: ["main.luau"],
  tuning: [],
  actions: ["jump"],
  players,
  width: 320,
  height: 180,
  filter: null,
});

it("is not drawn again by the game's steps, nor by a read that differs only in its step", () => {
  useGame.setState({ said: said(1), problem: null, tables: null });
  useStudio.setState({ step: 1 });
  render(<GameCard />);
  drawn.card = 0;
  for (let step = 2; step < 30; step++)
    act(() => {
      useStudio.setState({ step });
      useGame.setState({ said: said(step) });
    });
  expect(drawn.card).toBe(0);
  // What the game says changed: drawn again, once.
  act(() => useGame.setState({ said: said(30, 2) }));
  expect(drawn.card).toBe(1);
});
