import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  onDisk: [] as string[],
  rejected: [] as string[],
  calls: [] as string[],
  stack: [] as { kind: string; files: string[]; other: string[] }[],
  at: 0,
  discardFails: null as string | null,
  files: null as (() => void) | null,
  saved: null as ((e: { type: string; path: string }) => void) | null,
  shown: null as (() => void) | null,
  live: false,
  refreshed: 0,
}));

vi.mock("@/platform/ipc", () => {
  const frame = { step: 90, width: 960, height: 540, png: "", ms: 1, sentAt: 0 };
  return {
    call: async (run: Promise<unknown>) => run,
    onIdeEvent: (_type: string, listener: () => void) => ((world.files = listener), () => {}),
    commands: {
      fsReadText: async () => "the scene as written",
      engineTrialChanges: async () => world.onDisk.map((path) => ({ path, kind: "changed" })),
      engineTrialFollow: async () => (world.calls.push("follow"), frame),
      engineTrialEnd: async () => (world.calls.push("end"), true),
      engineTrialKeep: async (paths: string[] | null) => {
        world.calls.push(paths ? `keep ${paths.join(",")}` : "keep");
        if (!paths) {
          world.stack = [...world.stack.slice(0, world.at), { kind: "kept", files: world.onDisk, other: world.onDisk }];
          world.at = world.stack.length;
        }
        world.onDisk = paths ? world.onDisk.filter((path) => !paths.includes(`/game/${path}`)) : [];
        return null;
      },
      engineTrialDiscard: async () => {
        if (world.discardFails) throw new Error(world.discardFails);
        world.calls.push("discard");
        world.stack = [
          ...world.stack.slice(0, world.at),
          { kind: "putBack", files: world.onDisk, other: world.onDisk },
        ];
        world.at = world.stack.length;
        world.rejected = world.onDisk;
        world.onDisk = [];
        return world.rejected;
      },
      // A stack like the host's: each step knows what was on trial on its other side.
      engineSteps: async () => ({
        // The step an undo would take, as the host says it.
        kind: world.stack[world.at - 1]?.kind ?? null,
        step: world.at,
        files: world.stack[world.at - 1]?.files ?? [],
        undo: world.at,
        redo: world.stack.length - world.at,
      }),
      engineStepsList: async () =>
        world.stack.map((one, i) => ({
          step: i + 1,
          kind: one.kind,
          files: one.files,
          what: null,
          undone: i >= world.at,
          fromTop: i >= world.at ? i - world.at : world.at - 1 - i,
        })),
      engineTrialUndo: async () => {
        world.calls.push("undo");
        const step = world.stack[world.at - 1]!;
        world.at -= 1;
        [world.onDisk, step.other] = [step.other, world.onDisk];
        return {
          kind: step.kind,
          step: world.at + 1,
          files: step.files,
          undo: world.at,
          redo: world.stack.length - world.at,
          live: world.live && step.kind === "thing",
        };
      },
      engineTrialRedo: async () => {
        world.calls.push("redo");
        const step = world.stack[world.at]!;
        world.at += 1;
        [world.onDisk, step.other] = [step.other, world.onDisk];
        return {
          kind: step.kind,
          step: world.at,
          files: step.files,
          undo: world.at,
          redo: world.stack.length - world.at,
          live: world.live && step.kind === "thing",
        };
      },
    },
  };
});
vi.mock("@/editor/api", () => ({
  onEditorEvent: (listener: (e: { type: string; path: string }) => void) => ((world.saved = listener), () => {}),
}));
vi.mock("./frames", () => ({ onShown: (listener: () => void) => ((world.shown = listener), () => {}) }));
vi.mock("./layout", async () => {
  const { create } = await import("zustand");
  return { useStudioLayout: create(() => ({ layout: "studio" as string | null })), composerAtHand: () => {} };
});
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  return {
    useStudio: create(() => ({
      phase: "ready",
      project: "/game/game.toml",
      step: 90,
      keyboard: false,
      reloads: [] as { number: number; script: string }[],
    })),
    refreshGame: async () => void world.refreshed++,
    beginComparison: async () => (
      world.calls.push("begin"),
      { step: 90, width: 960, height: 540, png: "", ms: 1, sentAt: 0 }
    ),
  };
});

import {
  discardChange,
  installTrial,
  keepChange,
  OPENS_AFTER_MS,
  SAVE_TO_RELOAD_MS,
  setDivide,
  SETTLE_MS,
  toggleComparing,
  ASKS_FOR_MS,
  groupSteps,
  moveStep,
  ownEdit,
  useTrial,
} from "./trial";
import { writingForThePerson } from "./forThePerson";
import { useStudioLayout } from "./layout";
import { useStudio } from "./store";

const reload = (number: number, script: string) => ({ number, script, step: 10, ok: true, error: null });
let off: () => void;
const calls = world.calls;

beforeEach(() => {
  vi.useFakeTimers();
  world.onDisk = [];
  world.stack = [];
  world.at = 0;
  world.calls.length = 0;
  world.discardFails = null;
  world.live = false;
  world.refreshed = 0;
  useStudio.setState({ phase: "ready", project: "/game/game.toml", reloads: [], keyboard: false });
  useStudioLayout.setState({ layout: "studio" });
  off = installTrial();
});
afterEach(() => {
  off();
  vi.useRealTimers();
});

const settle = () => vi.advanceTimersByTimeAsync(SETTLE_MS + 10);
const changed = async (...paths: string[]) => {
  world.onDisk = paths;
  world.files?.();
  await settle();
};

describe("a change on trial", () => {
  it("is whatever differs from the kept game once the files are quiet", async () => {
    expect(useTrial.getState().changes).toEqual([]);
    await changed("main.luau", "level.toml");
    expect(useTrial.getState().changes.map((c) => c.path)).toEqual(["main.luau", "level.toml"]);
  });

  it("what changed while the game was not open is the game as found, not a change to judge", async () => {
    const open = async () => {
      useStudio.setState({ phase: "starting" });
      useStudio.setState({ phase: "ready" });
      await settle();
    };
    localStorage.clear();
    // Files differ from the kept copy when the game is opened: nobody here asked for that.
    world.onDisk = ["room1.toml", "main.luau"];
    await open();
    expect(world.calls).toContain("keep /game/room1.toml,/game/main.luau");
    expect(useTrial.getState()).toMatchObject({ changes: [], decisions: [] });
    // A change made while it is open waits, and still waits when the game is opened again.
    world.calls.length = 0;
    await changed("main.luau");
    expect(useTrial.getState().changes.map((c) => c.path)).toEqual(["main.luau"]);
    await open();
    expect(world.calls.filter((c) => c.startsWith("keep"))).toEqual([]);
    expect(useTrial.getState().changes.map((c) => c.path)).toEqual(["main.luau"]);
    localStorage.clear();
  });

  it("a change made a moment after the game opened is a change: the game as found is asked for at once", async () => {
    localStorage.clear();
    useStudio.setState({ phase: "starting" });
    useStudio.setState({ phase: "ready" });
    // No waiting for quiet files: the found game is already asked for.
    await vi.advanceTimersByTimeAsync(0);
    expect(world.calls.filter((c) => c.startsWith("keep"))).toEqual([]);
    // Well inside the time the files take to settle, something changes a file.
    await changed("main.luau");
    expect(world.calls.filter((c) => c.startsWith("keep"))).toEqual([]);
    expect(useTrial.getState().changes.map((c) => c.path)).toEqual(["main.luau"]);
    localStorage.clear();
  });

  it("does not hold what the person saves in the editor: that is kept as it is made", async () => {
    world.onDisk = ["main.luau"];
    world.saved?.({ type: "docSaved", path: "/game/main.luau" });
    await settle();
    expect(calls).toEqual(["keep /game/main.luau"]);
    expect(useTrial.getState().changes).toEqual([]);
  });

  it("Save the test leaves nothing on trial: the test's files are the person's, an agent's change still waits", async () => {
    await changed("main.luau");
    const test = ["bridge.toml", "tests/bridge.run", "shots/bridge-end.png"];
    let answer!: () => void;
    // As the door saves a test: its files land on disk, then are kept as written before it answers.
    const saving = writingForThePerson(
      new Promise<void>((done) => (answer = done)).then(() => {
        world.onDisk = world.onDisk.filter((path) => !test.includes(path));
      }),
    );
    await changed("main.luau", ...test);
    expect(useTrial.getState().changes.map((c) => c.path)).toEqual(["main.luau"]);
    answer();
    await saving;
    await settle();
    expect(useTrial.getState().changes.map((c) => c.path)).toEqual(["main.luau"]);
  });

  it("knows a reload as the person's when they had just saved that script in the editor", async () => {
    world.saved?.({ type: "docSaved", path: "/game/main.luau" });
    useStudio.setState({ reloads: [reload(1, "main.luau")] });
    // Another script, and the same one long after the save, changed some other way.
    useStudio.setState({
      reloads: [reload(1, "main.luau"), reload(2, "kit.luau")],
    });
    await vi.advanceTimersByTimeAsync(SAVE_TO_RELOAD_MS + 1);
    useStudio.setState({
      reloads: [reload(1, "main.luau"), reload(2, "kit.luau"), reload(3, "main.luau")],
    });
    expect(useTrial.getState().yours).toEqual([1]);
  });

  it("is shown beside the kept game, which follows every picture, until told to stop", async () => {
    await toggleComparing();
    expect(calls).toEqual([]); // nothing on trial: nothing to compare
    await changed("main.luau");
    await toggleComparing();
    expect(calls).toEqual(["begin"]);
    expect(useTrial.getState().comparing).toBe(true);
    // Every picture of the game on disk brings the kept game to the same step.
    world.shown?.();
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual(["begin", "follow"]);
    calls.length = 1;
    await toggleComparing();
    expect(calls).toEqual(["begin", "end"]);
    expect(useTrial.getState()).toMatchObject({ comparing: false, changes: [{ path: "main.luau" }] });
  });

  it("ends with Keep or with Not this one, and either way nothing is on trial", async () => {
    await changed("main.luau");
    await toggleComparing();
    await keepChange();
    expect(calls).toEqual(["begin", "keep"]);
    expect(useTrial.getState()).toMatchObject({ comparing: false, changes: [] });
    await changed("main.luau");
    await discardChange();
    expect(calls.at(-1)).toBe("discard");
    expect(useTrial.getState().changes).toEqual([]);
  });

  it("shows itself before and after once the files have been quiet, but not under the player's hands", async () => {
    useStudio.setState({ keyboard: true } as never);
    await changed("main.luau");
    await vi.advanceTimersByTimeAsync(OPENS_AFTER_MS + 10);
    expect(calls).toEqual([]);
    // Nothing on trial any more, then a new change with the keys free: it opens, once.
    await changed();
    useStudio.setState({ keyboard: false } as never);
    await changed("main.luau");
    await vi.advanceTimersByTimeAsync(OPENS_AFTER_MS + 10);
    expect(calls).toEqual(["begin"]);
    await toggleComparing();
    await changed("main.luau", "kit.luau");
    await vi.advanceTimersByTimeAsync(OPENS_AFTER_MS + 10);
    expect(calls).toEqual(["begin", "end"]);
  });

  it("the person's own step on a game with a change on trial opens nothing", async () => {
    // A change that could not show itself: the person was at the game's keys.
    useStudio.setState({ keyboard: true } as never);
    await changed("main.luau");
    await vi.advanceTimersByTimeAsync(OPENS_AFTER_MS + 10);
    useStudio.setState({ keyboard: false } as never);
    // Their own write to a scene reports the files as changed; nothing new is on trial.
    await changed("main.luau");
    await vi.advanceTimersByTimeAsync(OPENS_AFTER_MS + 10);
    expect(calls).toEqual([]);
    expect(useTrial.getState()).toMatchObject({ comparing: false, changes: [{ path: "main.luau" }] });
    // A file that was not on trial before is a change showing itself.
    await changed("main.luau", "room1.toml");
    await vi.advanceTimersByTimeAsync(OPENS_AFTER_MS + 10);
    expect(calls).toEqual(["begin"]);
  });

  it("a file on trial that the person edits is theirs: kept as it is, said once on the rail", async () => {
    await changed("main.luau", "room1.toml");
    await ownEdit("room1.toml");
    expect(calls).toContain("keep /game/room1.toml");
    expect(useTrial.getState().changes.map((c) => c.path)).toEqual(["main.luau"]);
    expect(useTrial.getState().decisions).toMatchObject([{ kind: "yours", files: ["room1.toml"] }]);
    // The same from a save in the editor; a file that was not on trial says nothing.
    world.saved?.({ type: "docSaved", path: "/game/main.luau" });
    await settle();
    world.saved?.({ type: "docSaved", path: "/game/kit.luau" });
    await settle();
    expect(useTrial.getState().changes).toEqual([]);
    expect(useTrial.getState().decisions.map((d) => [d.kind, d.files[0]])).toEqual([
      ["yours", "room1.toml"],
      ["yours", "main.luau"],
    ]);
  });

  it("a copy or a removal the running game took is undone in it as it runs, not loaded again", async () => {
    world.stack = [{ kind: "thing", files: ["room1.toml"], other: [] }];
    world.at = 1;
    world.live = true;
    useTrial.setState({ undo: 1 });
    await moveStep("undo");
    expect(world.refreshed).toBe(1);
    expect(useTrial.getState().decisions.at(-1)).toMatchObject({ kind: "thingBack" });
    // A game that did not take it loads the file by itself: nothing is read here.
    world.live = false;
    await moveStep("redo", true);
    expect(world.refreshed).toBe(1);
  });

  it("moves a gesture made of several steps as one: one undo takes all of it back, one redo does it again", async () => {
    const step = () => ({ kind: "thing", files: ["room1.toml"], other: [] });
    world.stack = [step(), step(), step(), step()];
    world.at = 4;
    groupSteps([2, 3, 4]);
    useTrial.setState({ undo: 4, redo: 0 });
    await moveStep("undo");
    expect(world.at).toBe(1);
    expect(calls.filter((c) => c === "undo")).toHaveLength(3);
    // The step before the gesture is a step of its own.
    await moveStep("undo");
    expect(world.at).toBe(0);
    await moveStep("redo", true);
    expect(world.at).toBe(1);
    await moveStep("redo", true);
    expect(world.at).toBe(4);
    expect(useTrial.getState()).toMatchObject({ undo: 4, redo: 0 });
  });

  it("a gesture of one game is not the next game's: there one undo takes back one edit", async () => {
    // A turn in one game: three of its numbers, one gesture.
    const value = () => ({ kind: "value", files: ["room1.toml"], other: [] });
    world.stack = [value(), value(), value()];
    world.at = 3;
    groupSteps([1, 2, 3]);
    // Another game opens; its stack has steps by the same numbers, each an edit of its own.
    useStudio.setState({ phase: "starting", project: "/other/game.toml" });
    useStudio.setState({ phase: "ready" });
    world.stack = [value(), value(), value()];
    world.at = 3;
    useTrial.setState({ undo: 3, redo: 0 });
    await moveStep("undo");
    expect(calls.filter((c) => c === "undo")).toHaveLength(1);
    expect(world.at).toBe(2);
    await moveStep("redo");
    expect(calls.filter((c) => c === "redo")).toHaveLength(1);
    expect(world.at).toBe(3);
  });

  it("a step grouped again is in one gesture only: the newest", async () => {
    const value = () => ({ kind: "value", files: ["room1.toml"], other: [] });
    world.stack = [value(), value(), value(), value()];
    world.at = 4;
    groupSteps([2, 3]);
    groupSteps([3, 4]);
    useTrial.setState({ undo: 4, redo: 0 });
    await moveStep("undo");
    expect(world.at).toBe(2);
    await moveStep("undo");
    expect(world.at).toBe(1);
    expect(calls.filter((c) => c === "undo")).toHaveLength(3);
  });

  it("leaves a mark for every decision, and Not this one can be taken back", async () => {
    await changed("main.luau");
    await discardChange();
    expect(useTrial.getState()).toMatchObject({
      canUndo: true,
      undo: 1,
      decisions: [{ kind: "putBack", step: 90, files: ["main.luau"] }],
    });
    // The button that names the decision takes it back at once.
    await moveStep("undo", true);
    expect(calls).toEqual(["discard", "undo"]);
    expect(useTrial.getState()).toMatchObject({ canUndo: false, undo: 0, redo: 1, changes: [{ path: "main.luau" }] });
    expect(useTrial.getState().decisions.map((d) => d.kind)).toEqual(["putBack", "broughtBack"]);
    // Brought back, it does not open by itself again, and there is nothing more to undo.
    await vi.advanceTimersByTimeAsync(OPENS_AFTER_MS + 10);
    await moveStep("undo");
    expect(calls).toEqual(["discard", "undo"]);
    await keepChange();
    expect(useTrial.getState().decisions.map((d) => d.kind)).toEqual(["putBack", "broughtBack", "kept"]);
    expect(useTrial.getState().canUndo).toBe(false);
  });

  it("undoes and redoes any number of steps, a Keep among them", async () => {
    await changed("main.luau");
    await keepChange();
    await changed("kit.luau");
    await discardChange();
    expect(useTrial.getState()).toMatchObject({ undo: 2, redo: 0 });
    await moveStep("undo", true);
    await moveStep("undo", true);
    // The Keep is undone: its change is on trial again, and both steps can be done again.
    expect(useTrial.getState()).toMatchObject({ undo: 0, redo: 2, changes: [{ path: "main.luau" }] });
    expect(useTrial.getState().decisions.map((d) => d.kind)).toEqual(["kept", "putBack", "broughtBack", "unkept"]);
    await moveStep("redo", true);
    await moveStep("redo", true);
    await moveStep("redo", true);
    expect(useTrial.getState()).toMatchObject({ undo: 2, redo: 0, changes: [] });
    expect(
      useTrial
        .getState()
        .decisions.map((d) => d.kind)
        .slice(-2),
    ).toEqual(["kept", "putBack"]);
    expect(calls.filter((c) => c === "redo")).toHaveLength(2);
  });

  it("by the key, says which decision it would undo and undoes it when pressed again", async () => {
    await changed("main.luau");
    await discardChange();
    await moveStep("undo");
    // Nothing is undone: the rail says what the next press takes back.
    expect(calls).toEqual(["discard"]);
    expect(useTrial.getState()).toMatchObject({
      undo: 1,
      changes: [],
      asking: { number: 1, kind: "putBack", files: ["main.luau"], step: 90, direction: "undo" },
    });
    await moveStep("undo");
    expect(calls).toEqual(["discard", "undo"]);
    expect(useTrial.getState()).toMatchObject({ asking: null, undo: 0, changes: [{ path: "main.luau" }] });
    expect(useTrial.getState().decisions.map((d) => d.kind)).toEqual(["putBack", "broughtBack"]);
  });

  it("by the key, redo of a decision is said first too, in the same way, and made on the second press", async () => {
    await changed("main.luau");
    await discardChange();
    await moveStep("undo", true);
    expect(useTrial.getState()).toMatchObject({ undo: 0, redo: 1, changes: [{ path: "main.luau" }] });
    await moveStep("redo");
    // Nothing is redone: the rail says what the next press makes again.
    expect(calls).toEqual(["discard", "undo"]);
    expect(useTrial.getState()).toMatchObject({
      redo: 1,
      asking: { number: 1, kind: "putBack", files: ["main.luau"], direction: "redo" },
    });
    // The other key is another question: undo is not what was said.
    await moveStep("redo");
    expect(calls).toEqual(["discard", "undo", "redo"]);
    expect(useTrial.getState()).toMatchObject({ asking: null, undo: 1, redo: 0, changes: [] });
    // And undo of it, asked after a redo was said for another step, asks for itself.
    await moveStep("undo");
    expect(useTrial.getState().asking).toMatchObject({ kind: "putBack", direction: "undo" });
    expect(calls).toEqual(["discard", "undo", "redo"]);
  });

  it("forgets the question when it is not answered, and asks again", async () => {
    await changed("main.luau");
    await keepChange();
    await moveStep("undo");
    expect(useTrial.getState().asking).toMatchObject({ kind: "kept" });
    await vi.advanceTimersByTimeAsync(ASKS_FOR_MS + 10);
    expect(useTrial.getState().asking).toBeNull();
    await moveStep("undo");
    expect(useTrial.getState().asking).toMatchObject({ kind: "kept" });
    expect(calls).not.toContain("undo");
  });

  it("says why when the files could not be put back, and keeps the change on trial", async () => {
    await changed("main.luau");
    world.discardFails = "main.luau is locked";
    await discardChange();
    expect(useTrial.getState()).toMatchObject({ problem: "main.luau is locked", changes: [{ path: "main.luau" }] });
  });

  it("forgets everything when the game stops, and keeps the divider on the picture", async () => {
    await changed("main.luau");
    setDivide(1.4);
    expect(useTrial.getState().divide).toBe(1);
    setDivide(Number.NaN);
    expect(useTrial.getState().divide).toBe(1);
    useStudio.setState({ phase: "stopped" } as never);
    expect(useTrial.getState()).toMatchObject({ changes: [], comparing: false, divide: 0.5 });
  });
});
