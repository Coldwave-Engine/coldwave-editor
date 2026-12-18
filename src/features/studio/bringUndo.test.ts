/**
 * Undo under what came in is the game's undo stack: while the bring-in is the next step to undo,
 * it undoes it there (⌘Z's way); once ⌘Z has moved on, the line's Undo goes and nothing is undone.
 */
import { beforeEach, expect, it, vi } from "vitest";

const steps = vi.hoisted(() => ({ next: 0, undone: 0 }));
vi.mock("@/platform/dialog", () => ({ open: async () => null }));
vi.mock("@/platform/ipc", async (real) => ({
  ...(await real<typeof import("@/platform/ipc")>()),
  call: async (value: unknown) => value,
  commands: { engineSteps: () => ({ step: steps.next, undo: 1, redo: 0, kind: "files", files: [] }) },
}));
vi.mock("./trial", () => ({
  beforeWriting: async () => 7,
  moveStep: async () => void steps.undone++,
}));

import { undoBringIn, useLibrary } from "./library";
import { useStudio } from "./store";

beforeEach(() => {
  steps.undone = 0;
  useStudio.setState({ project: "/games/ballast/game.toml" });
  useLibrary.setState({ came: { paths: ["art/bat.png"], said: "bat.png came in", step: 7 } });
});

it("undoes the bring-in on the game's undo stack while it is the next step", async () => {
  steps.next = 7;
  await undoBringIn();
  expect(steps.undone).toBe(1);
});

it("does nothing once ⌘Z has moved on, and its Undo goes", async () => {
  steps.next = 9;
  await undoBringIn();
  expect(steps.undone).toBe(0);
  expect(useLibrary.getState().came).toBeNull();
});
