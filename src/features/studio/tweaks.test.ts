import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  calls: [] as string[],
  hasTable: true,
  scene: "x = 1",
  steps: 0,
  refuses: null as string | null,
  said: [] as unknown[],
}));

vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: {
    engineKeepValue: async (
      scene: string,
      name: string,
      component: string,
      field: string,
      value: { value: unknown },
      turn: number[] | null,
    ) => {
      world.calls.push(
        `${scene} ${name} ${component}.${field}=${String(value.value)}${turn ? ` of ${turn.join(" ")}` : ""}`,
      );
      if (world.refuses) throw { kind: "permissionDenied", message: world.refuses };
      if (!world.hasTable) return 0;
      // A scene that writes a turn in degrees: the host writes the whole turn at the first of
      // its numbers, and the others answer that same step.
      if (turn && world.scene.startsWith("turn")) {
        const now = `turn of ${turn.join(" ")}`;
        if (world.scene === now) return world.steps;
        world.scene = now;
        return ++world.steps;
      }
      world.scene = `${field} = ${String(value.value)}`;
      return ++world.steps;
    },
    fsReadText: async () => world.scene,
    engineSet: async (entity: string, component: string, field: string, value: { value: unknown }) => {
      world.calls.push(`set ${entity} ${component}.${field}=${String(value.value)}`);
      return null;
    },
  },
}));

// The store's own setField reloads the card and the picture; here only the value sent matters.
vi.mock("./store", async (original) => ({
  ...(await original<typeof import("./store")>()),
  setField: async (component: string, field: string, value: { value: unknown }) => {
    world.calls.push(`set 7 ${component}.${field}=${String(value.value)}`);
    return true;
  },
}));

import { useStudio } from "./store";
import { sayRefusalsWith } from "./unwritable";
import {
  changedKey,
  isOwnContent,
  noteTweak,
  setByHand,
  resetTweaks,
  unwrittenTask,
  useTweaks,
  valueStepMoved,
  WRITES_AFTER_MS,
  writeTweaks,
} from "./tweaks";

function pick(name: string | null) {
  useStudio.setState({
    project: "/game/game.toml",
    scene: "court.toml",
    step: 42,
    selection: "7",
    entities: [{ id: "7", name }] as never,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  world.calls = [];
  world.hasTable = true;
  world.scene = "x = 1";
  world.steps = 0;
  world.refuses = null;
  world.said = [];
  // Where the dock would say a refused write (unwritableDock.ts).
  sayRefusalsWith((said) => void world.said.push(said.what));
  resetTweaks();
});
afterEach(() => vi.useRealTimers());

describe("values set while the game runs", () => {
  it("keeps a turn's numbers with the whole turn, and a scene's degrees are one step that puts all of them back", async () => {
    pick("car");
    world.scene = "turn = { y = 20 }";
    const num = (value: number) => ({ kind: "number" as const, value });
    const [from, next] = [[0, 0.2, 0, 0.98] as const, [0, 0.3, 0, 0.95] as const];
    noteTweak("Transform", "qy", num(next[1]), num(from[1]), undefined, "turn 1", next);
    noteTweak("Transform", "qw", num(next[3]), num(from[3]), undefined, "turn 1", next);
    await vi.advanceTimersByTimeAsync(WRITES_AFTER_MS + 10);
    expect(world.calls).toEqual([
      "court.toml car Transform.qy=0.3 of 0 0.3 0 0.95",
      "court.toml car Transform.qw=0.95 of 0 0.3 0 0.95",
    ]);
    expect(world.steps).toBe(1);
    // The rail says the turn once, in the angles the Inspector shows, not the engine's four numbers.
    expect(useTweaks.getState().written.map((w) => w.what)).toEqual(["car turned to 0°, 35°, 0°"]);
    world.calls = [];
    expect(await valueStepMoved(1, "undo")).toBe("car turned to 0°, 35°, 0°");
    expect(world.calls).toEqual(["set 7 Transform.qy=0.2", "set 7 Transform.qw=0.98"]);
    world.calls = [];
    await valueStepMoved(1, "redo");
    expect(world.calls).toEqual(["set 7 Transform.qy=0.3", "set 7 Transform.qw=0.95"]);
  });

  it("writes the last value of a drag once, after the hand stops, and marks the rail", async () => {
    pick("ball");
    for (const x of [100, 110, 120]) noteTweak("Transform", "x", { kind: "number", value: x });
    expect(world.calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(WRITES_AFTER_MS + 10);
    expect(world.calls).toEqual(["court.toml ball Transform.x=120"]);
    expect(useTweaks.getState().written).toMatchObject([{ step: 42, what: "ball Transform.x = 120" }]);
    // The scene file changing now is this write, not somebody else's edit.
    expect(await isOwnContent("/game/court.toml")).toBe(true);
    expect(await isOwnContent("/game/other.toml")).toBe(false);
  });

  it("a write the folder refuses is said, and the value goes back to what the file holds", async () => {
    pick("ball");
    world.refuses = "Not written: the folder cannot be written.";
    const [was, now] = [
      { kind: "number", value: 240 },
      { kind: "number", value: 247 },
    ] as const;
    noteTweak("Transform", "x", now, was);
    await writeTweaks();
    expect(world.calls).toEqual(["court.toml ball Transform.x=247", "set 7 Transform.x=240"]);
    expect(world.said).toHaveLength(1);
    expect(world.said[0]).toMatchObject({
      props: { role: "status", title: world.refuses, children: "Not written: the folder cannot be written" },
    });
    // No mark on the rail, no step, nothing left for the agent to write, and no diamond: the value is the file's.
    const s = useTweaks.getState();
    expect([s.written, s.unwritten]).toEqual([[], []]);
    expect(setByHand(s, changedKey("ball", "Transform", "x"), was)).toBe(false);
    expect(world.scene).toBe("x = 1");
    // Any other failure is as it was: the value waits in the unwritten list, and nothing is said here.
    world.refuses = "E0431: no table for ball";
    noteTweak("Transform", "x", now, was);
    await writeTweaks();
    expect(useTweaks.getState().unwritten).toHaveLength(1);
    expect(world.said).toHaveLength(1);
  });

  it("knows its own write by what the file holds: an edit from outside a moment later is not swallowed", async () => {
    pick("ball");
    noteTweak("Transform", "x", { kind: "number", value: 120 });
    await writeTweaks();
    expect(await isOwnContent("/game/court.toml")).toBe(true);
    // Somebody else writes the scene right after us.
    world.scene = "x = 120\n# and a new thing";
    expect(await isOwnContent("/game/court.toml")).toBe(false);
  });

  it("a drag is one step, undone to the value before the hand first moved it, and redone", async () => {
    pick("ball");
    noteTweak("Transform", "x", { kind: "number", value: 100 }, { kind: "number", value: 40 });
    noteTweak("Transform", "x", { kind: "number", value: 120 }, { kind: "number", value: 100 });
    await writeTweaks();
    world.calls = [];
    // The host has put the scene file back; the running game follows, and the file is ours.
    world.scene = "x = 40";
    expect(await valueStepMoved(1, "undo")).toBe("ball Transform.x = 40");
    expect(world.calls).toEqual(["set 7 Transform.x=40"]);
    expect(await isOwnContent("/game/court.toml")).toBe(true);
    world.scene = "x = 120";
    expect(await valueStepMoved(1, "redo")).toBe("ball Transform.x = 120");
    expect(world.calls.at(-1)).toBe("set 7 Transform.x=120");
    // The thing was made again since (a part was put on it): the value goes to the thing
    // that has its name now, picked or not.
    useStudio.setState({ selection: null, entities: [{ id: "7.1", name: "ball" }] as never });
    expect(await valueStepMoved(1, "undo")).toBe("ball Transform.x = 40");
    expect(world.calls.at(-1)).toBe("set 7.1 Transform.x=40");
  });

  it("keeps a value with no line to write on for the agent, the newest per field", async () => {
    pick(null);
    noteTweak("Ember", "glow", { kind: "number", value: 0.5 });
    await writeTweaks();
    noteTweak("Ember", "glow", { kind: "number", value: 0.8 });
    await writeTweaks();
    expect(world.calls).toEqual([]);
    expect(useTweaks.getState().unwritten).toHaveLength(1);
    expect(unwrittenTask()).toContain("- 7 Ember.glow = 0.8");
  });

  it("does the same when the scene has no table for a named thing", async () => {
    pick("hero");
    world.hasTable = false;
    noteTweak("Body", "vx", { kind: "int", value: 3 });
    await writeTweaks();
    expect(useTweaks.getState().written).toEqual([]);
    expect(unwrittenTask()).toContain("- hero Body.vx = 3");
  });

  it("names a text of several lines it wrote, without writing it out", async () => {
    pick("room");
    noteTweak("Tilemap", "rows", { kind: "text", value: "##\n..\n" });
    await writeTweaks();
    expect(useTweaks.getState().written.at(-1)?.what).toBe("room Tilemap.rows");
  });
});
