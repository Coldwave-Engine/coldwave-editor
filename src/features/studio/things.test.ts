import { beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  calls: [] as unknown[][],
  result: { step: 7, name: "ball_2", live: false },
  refreshed: 0,
  /** What the scene file holds, read after a write. */
  file: "",
}));

vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: {
    engineEditThing: async (...args: unknown[]) => (world.calls.push(args), world.result),
    fsReadText: async () => world.file,
    engineSteps: async () => ({ kind: "thing", step: 7, files: ["court.toml"], undo: 1, redo: 0 }),
  },
  onIdeEvent: () => () => {},
}));
vi.mock("@/editor/api", () => ({ onEditorEvent: () => () => {} }));
vi.mock("./frames", () => ({ onShown: () => () => {} }));
vi.mock("./layout", async () => {
  const { create } = await import("zustand");
  return { useStudioLayout: create(() => ({ layout: "studio" })), composerAtHand: () => {} };
});
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  const useStudio = create(() => ({
    phase: "ready",
    project: "/game/game.toml",
    scene: "court.toml",
    step: 120,
    selection: "e3.0" as string | null,
    also: [] as string[],
    entities: [
      { id: "e3.0", name: "ball" as string | null },
      { id: "e9.0", name: null },
    ],
    values: [
      {
        component: "Transform",
        fields: [
          { name: "x", value: { kind: "number", value: 480 } },
          { name: "y", value: { kind: "number", value: 270 } },
        ],
      },
    ],
  }));
  return {
    useStudio,
    refreshGame: async () => void world.refreshed++,
    selectEntity: (id: string | null) => useStudio.setState({ selection: id, also: [] }),
    selectEntities: (ids: string[]) => useStudio.setState({ selection: ids[0] ?? null, also: ids.slice(1) }),
    picked: () => {
      const { selection, also } = useStudio.getState();
      return selection ? [selection, ...also] : [];
    },
  };
});

import { useStudio } from "./store";
import { COPY_OFFSET, deletePicked, duplicatePicked, followPick, pickMade, resetThings } from "./things";
import { resetTrial, useTrial } from "./trial";
import { isOwnContent } from "./tweaks";

beforeEach(() => {
  world.calls = [];
  world.result = { step: 7, name: "ball_2", live: false };
  world.refreshed = 0;
  world.file = "";
  resetThings();
  resetTrial();
  useStudio.setState({
    selection: "e3.0",
    entities: [
      { id: "e3.0", name: "ball" },
      { id: "e9.0", name: null },
    ],
  });
});

describe("the picked thing, by hand", () => {
  it("is taken out of its scene file as one step, and nothing stays picked", async () => {
    await deletePicked();
    expect(world.calls).toEqual([["court.toml", "ball", false, null, "e3.0"]]);
    expect(useStudio.getState().selection).toBeNull();
    expect(useTrial.getState()).toMatchObject({ undo: 1, problem: null });
    expect(useTrial.getState().decisions.at(-1)).toMatchObject({
      kind: "removed",
      files: ["ball", "court.toml"],
      step: 120,
    });
  });

  it("is copied a little to the side, and the copy is picked once the scene has loaded again", async () => {
    await duplicatePicked();
    expect(world.calls).toEqual([["court.toml", "ball", true, [480 + COPY_OFFSET, 270 - COPY_OFFSET], "e3.0"]]);
    expect(useTrial.getState().decisions.at(-1)).toMatchObject({ kind: "copied", files: ["ball", "court.toml"] });
    // Not there yet: the pick waits for the scene.
    pickMade();
    expect(useStudio.getState().selection).toBe("e3.0");
    useStudio.setState({ entities: [...useStudio.getState().entities, { id: "e12.0", name: "ball_2" }] });
    pickMade();
    expect(useStudio.getState().selection).toBe("e12.0");
  });

  it("a game that took the change as it runs is read again, not loaded again from the file", async () => {
    const path = "/game/court.toml";
    world.file = "[ball_2]";
    // The game did not take it: the file's report is somebody's edit, and the game loads it.
    await duplicatePicked();
    expect(world.refreshed).toBe(0);
    expect(await isOwnContent(path)).toBe(false);
    // It did: its things are read again where it stands, and the file's report is our own.
    world.result = { step: 8, name: "ball_3", live: true };
    await duplicatePicked();
    expect(world.refreshed).toBe(1);
    expect(await isOwnContent(path)).toBe(true);
    // Whatever is written there afterwards is not.
    world.file = "[ball_2]\n# by hand";
    expect(await isOwnContent(path)).toBe(false);
  });

  it("stays on its thing by name when the scene loads again and numbers things afresh", () => {
    followPick();
    // The ids move down one: e3.0 is another thing now, and the ball is e4.0.
    useStudio.setState({
      entities: [
        { id: "e3.0", name: "score" },
        { id: "e4.0", name: "ball" },
      ],
    });
    followPick();
    expect(useStudio.getState().selection).toBe("e4.0");
    // Gone from the scene: nothing is picked, rather than whatever took its number.
    useStudio.setState({ entities: [{ id: "e4.0", name: "score" }] });
    followPick();
    expect(useStudio.getState().selection).toBeNull();
  });

  it("says so and changes nothing when a script makes the thing", async () => {
    // No name: no table in a scene file. And a named thing the scene does not write.
    useStudio.setState({ selection: "e9.0" });
    await deletePicked();
    expect(world.calls).toEqual([]);
    expect(useTrial.getState().problem).toBe("e9.0 is made by a script: delete it there");
    useStudio.setState({ selection: "e3.0" });
    world.result = { step: 0, name: "", live: false };
    await duplicatePicked();
    expect(useTrial.getState().problem).toBe("ball is made by a script: duplicate it there");
    expect(useTrial.getState().decisions).toEqual([]);
  });
});
