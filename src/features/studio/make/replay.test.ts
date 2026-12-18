import { beforeEach, expect, it, vi } from "vitest";
import { create } from "zustand";
import type { FileFrom, SourceNote } from "../notes";

const io = vi.hoisted(() => ({ call: vi.fn(), before: vi.fn() }));
vi.mock("@/platform/ipc", () => ({
  call: io.call,
  // Read when the platform store is made: the tests run as no desktop.
  isTauri: () => false,
  commands: new Proxy(
    {},
    {
      get:
        (_, name) =>
        (...args: unknown[]) => ({ name, args }),
    },
  ),
}));
vi.mock("../dock", () => ({ useDock: create(() => ({ panel: null })) }));
vi.mock("../library", () => ({
  useLibrary: create(() => ({ picked: "art/two.png", files: [] as { path: string }[], kinds: {} })),
  loadLibrary: vi.fn(),
  pickFile: vi.fn(),
}));
vi.mock("../store", () => ({
  useStudio: create(() => ({
    project: "/game/game.toml",
    phase: "ready",
    values: [{ component: "Sprite", fields: [{ name: "image", value: { kind: "text", value: "art/one.png" } }] }],
  })),
}));
vi.mock("../trial", () => ({ beforeWriting: io.before }));
vi.mock("../notes", async (original) => ({
  ...(await original<typeof import("../notes")>()),
  readSources: vi.fn(),
  readFrom: vi.fn(),
}));
import { useLibrary } from "../library";
import { useSources } from "../notes";
import { useStudio } from "../store";
import { askTries, dropTries, keepTry, startReplay, useMake } from "./makeStore";
import { makeActions } from "./makeActions";
import { replayPlan } from "./replay";

const saved: Record<string, SourceNote> = {
  "art/three.png": { chain: "snail", step: 3, asked: "three", seed: 30, in: ["art/two.png"] },
  "art/one.png": {
    chain: "snail",
    step: 1,
    asked: "one",
    seed: 10,
    in: [],
    cell: [16, 12],
    frames: ["walk 4"],
    colours: ["#abc"],
  },
  "art/two.png": {
    chain: "snail",
    step: 2,
    asked: "two",
    seed: 20,
    in: ["art/one.png"],
    like: ["art/one.png"],
    cost: "0.00 · stub",
  },
};
beforeEach(() => {
  vi.clearAllMocks();
  useStudio.setState({ project: "/game/game.toml" });
  useMake.setState({ ...useMake.getInitialState(), tries: 2 });
  useLibrary.setState({
    picked: "art/two.png",
    files: Object.keys(saved).map((path) => ({ path })) as never,
    kinds: Object.fromEntries(Object.keys(saved).map((p) => [p, "sheet"])),
  });
  useSources.setState({
    notes: Object.fromEntries(
      Object.entries(saved).map(([path, note]) => [path, { path, note: structuredClone(note) } as FileFrom]),
    ),
  });
  io.call.mockImplementation(async ({ name, args }: { name: string; args: unknown[] }) => {
    if (name === "connectionsList")
      return { stub: true, connections: [{ id: "stub", sort: "stub", on: true, makes: ["sheets"] }] };
    if (name === "makeTries")
      return (args[1] as number[]).map((seed) => ({
        seed,
        name: "try.png",
        file: `/stub/${seed}.png`,
        kind: "sheets",
        cost: "stub · no cost",
      }));
    if (name === "makeTriesSeen") return [];
    if (name === "makeKeep") {
      const path = args[1] as string;
      useLibrary.setState((s) => ({ files: [...s.files!, { path } as never] }));
      return { path };
    }
    return true;
  });
});
const calls = (name: string) => io.call.mock.calls.map(([c]) => c).filter((c) => c.name === name);
async function keep() {
  useMake.setState({ picked: 1 });
  await keepTry("picked thing");
}

it("plans this, from here and all in recorded order without changing the notes", () => {
  const notes = useSources.getState().notes;
  const before = structuredClone(notes);
  for (const [scope, paths] of [
    ["this", ["art/two.png"]],
    ["from", ["art/two.png", "art/three.png"]],
    ["all", ["art/one.png", "art/two.png", "art/three.png"]],
  ] as const)
    expect(replayPlan(notes, "art/two.png", scope).map((s) => s.path)).toEqual(paths);
  expect(replayPlan(notes, "plain.png", "all")).toEqual([]);
  expect(notes).toEqual(before);
});

it("replays through tries, protects the kept file even when a live preview has its path, and keeps old notes intact", async () => {
  const before = structuredClone(useSources.getState().notes);
  await startReplay("this");
  expect(calls("makeTries")[0].args).toEqual(["sheets", [20, 21]]);
  expect(calls("makeKeep")).toHaveLength(0);
  useMake.setState({ seen: { at: "art/two.png", tries: [] } });
  await keep();
  const [, path, note, replace] = calls("makeKeep")[0].args;
  expect(path).not.toBe("art/two.png");
  expect(replace).toBe(false);
  expect(note).toMatchObject({
    chain: "snail",
    step: 2,
    in: ["art/one.png"],
    asked: "two",
    seed: 20,
    cost: "stub · no cost",
  });
  expect(io.before).toHaveBeenCalledWith([path, `${path}.from.toml`], "made");
  expect(useSources.getState().notes).toEqual(before);
  await keep();
  expect(calls("makeKeep")).toHaveLength(1);
});

it("waits for each keep, carries saved settings and feeds fresh kept outputs to later steps", async () => {
  await startReplay("all");
  expect(calls("makeTries")).toHaveLength(1);
  await keep();
  const first = calls("makeKeep")[0].args;
  expect(first[2]).toMatchObject({ cell: [16, 12], frames: ["walk 4"], colours: ["#abc"] });
  expect(calls("makeTries")).toHaveLength(2);
  await keep();
  const second = calls("makeKeep")[1].args;
  expect(second[2]).toMatchObject({ chain: "snail", step: 2, in: [first[1]], like: [first[1]] });
  await keep();
  expect(calls("makeKeep")[2].args[2]).toMatchObject({ step: 3, in: [second[1]] });
  expect(calls("makeTries")).toHaveLength(3);
  expect(useMake.getState().replay).toBeNull();
});

it("Not these cancels the remaining replay without any write", async () => {
  await startReplay("from");
  dropTries();
  expect(useMake.getState().replay).toBeNull();
  expect(calls("makeKeep")).toHaveLength(0);
  expect(calls("makeTries")).toHaveLength(1);
});

it("uses a fresh name on repeated replay and avoids an orphan note too", async () => {
  useLibrary.setState((s) => ({ files: [...s.files!, { path: "art/two_2.png.from.toml" } as never] }));
  await startReplay("this");
  await keep();
  await startReplay("this");
  await keep();
  expect(calls("makeKeep").map((c) => c.args[1])).toEqual(["art/two_3.png", "art/two_4.png"]);
});

it("refuses the whole replay before asking if any step has no saved ask or no stub maker", async () => {
  useLibrary.setState((s) => ({ kinds: { ...s.kinds, "art/three.png": "model" } }));
  await startReplay("all");
  expect(calls("makeTries")).toHaveLength(0);
  expect(useMake.getState().problem).toBeTruthy();
});

it("does not lose the pending replay on a failed keep", async () => {
  await startReplay("from");
  io.before.mockRejectedValueOnce(new Error("write refused"));
  await keep();
  expect(useMake.getState().replay?.steps[0]?.path).toBe("art/two.png");
  expect(calls("makeTries")).toHaveLength(1);
  expect(useMake.getState().problem).toContain("write refused");
});

it.each(["drop", "project"])("ignores an answer arriving after %s", async (stop) => {
  let answer!: (value: unknown) => void;
  io.call.mockImplementationOnce(async () => ({
    stub: true,
    connections: [{ id: "stub", on: true, makes: ["sheets"] }],
  }));
  const original = io.call.getMockImplementation()!;
  io.call.mockImplementation((c) =>
    c.name === "makeTries"
      ? new Promise((resolve) => {
          answer = resolve;
        })
      : original(c),
  );
  const pending = startReplay("this");
  await vi.waitFor(() => expect(answer).toBeDefined());
  if (stop === "drop") dropTries();
  else useStudio.setState({ project: "/other/game.toml" });
  answer([]);
  await pending;
  expect(useMake.getState().made).toBeNull();
  expect(useMake.getState().replay).toBeNull();
});

it("keeps an earlier picked version's ask for this step, and uses standing versions for all", () => {
  const notes: Record<string, FileFrom> = {
    ...useSources.getState().notes,
    "art/early.png": {
      path: "art/early.png",
      note: { ...saved["art/two.png"], asked: "old ask", kept: "@1" },
    } as FileFrom,
  };
  notes["art/two.png"] = { ...notes["art/two.png"]!, note: { ...saved["art/two.png"], kept: "@2" } };
  expect(replayPlan(notes, "art/early.png", "this")[0]?.note.asked).toBe("old ask");
  expect(replayPlan(notes, "art/early.png", "all")[1]?.path).toBe("art/two.png");
});

it("refuses an absent stub or saved ask without making any tries", async () => {
  io.call.mockResolvedValueOnce({ stub: false, connections: [] });
  await startReplay("this");
  expect(calls("makeTries")).toHaveLength(0);
  useSources.setState((s) => ({
    notes: { ...s.notes, "art/two.png": { ...s.notes["art/two.png"]!, note: { chain: "snail", step: 2 } } },
  }));
  await startReplay("this");
  expect(calls("makeTries")).toHaveLength(0);
});

it("does not keep twice while the first write waits, or advance after a change of game", async () => {
  let proceed!: () => void;
  io.before.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        proceed = resolve;
      }),
  );
  await startReplay("all");
  const pending = keep();
  await vi.waitFor(() => expect(proceed).toBeDefined());
  await keep();
  expect(io.before).toHaveBeenCalledTimes(1);
  useStudio.setState({ project: "/other/game.toml" });
  useMake.setState({ keeping: true }); // A write in the new game owns this flag now.
  proceed();
  await pending;
  expect(useMake.getState().keeping).toBe(true);
  expect(calls("makeKeep")).toHaveLength(0);
  expect(calls("makeTries")).toHaveLength(1);
});

it.each(["this", "from", "all"] as const)(
  "registers and runs the %s replay action through the same local tries",
  async (scope) => {
    const action = makeActions().find((a) => a.id === `studio.make.replay.${scope}`)!;
    expect(action).toBeDefined();
    await action.run({} as never);
    expect(calls("makeTries")).toHaveLength(1);
    expect(useMake.getState().replay?.steps.map((step) => step.step)).toEqual(
      scope === "this" ? [2] : scope === "from" ? [2, 3] : [1, 2, 3],
    );
  },
);

it("replays downstream inputs through a newly kept step even when they name an earlier keep", async () => {
  useSources.setState((s) => ({
    notes: {
      ...s.notes,
      "art/later.png": { path: "art/later.png", note: { ...saved["art/two.png"], kept: "@9" } } as FileFrom,
    },
  }));
  useLibrary.setState((s) => ({ kinds: { ...s.kinds, "art/later.png": "sheet" } }));
  await startReplay("all");
  await keep();
  await keep();
  await keep();
  const kept = calls("makeKeep");
  expect(kept[2].args[2].in).toEqual([kept[1].args[1]]);
});

it.each(["dismiss", "keep", "all"])("keeps ordinary colours and seeds separate after replay %s", async (end) => {
  useMake.setState({ palette: ["#123456"], seeds: 80 });
  await startReplay(end === "all" ? "all" : "this");
  expect(calls("makeTries")).toHaveLength(1);
  expect(useMake.getState().palette).toEqual(["#123456"]);
  expect(useMake.getState().seeds).toBe(80);
  if (end === "dismiss") dropTries();
  else {
    await keep();
    if (end === "all") {
      await keep();
      await keep();
    }
    const replays = calls("makeKeep");
    expect(replays).toHaveLength(end === "all" ? 3 : 1);
    expect(replays[0].args[2].colours).toEqual(end === "all" ? ["#abc"] : []);
    dropTries();
  }
  useMake.setState({ words: "a new walk", like: null, seen: null });
  await askTries();
  expect(calls("makeTries").at(-1).args).toEqual(["sheets", [80, 81]]);
  await keep();
  expect(calls("makeKeep").at(-1).args[2]).toMatchObject({ colours: ["#123456"], seed: 80 });
  expect(useMake.getState().seeds).toBe(82);
});

it("allocates fresh seeds when a replay note has none, while retaining the current game palette", async () => {
  useSources.setState((s) => ({
    notes: {
      ...s.notes,
      "art/two.png": { ...s.notes["art/two.png"]!, note: { ...saved["art/two.png"], seed: undefined } },
    },
  }));
  useMake.setState({ seeds: 80, palette: ["#123456"] });
  await startReplay("this");
  expect(calls("makeTries")).toHaveLength(1);
  expect(calls("makeTries")[0].args).toEqual(["sheets", [80, 81]]);
  // A game's picture read may complete during the replay.
  useMake.setState({ palette: ["#654321"] });
  await keep();
  expect(calls("makeKeep")).toHaveLength(1);
  expect(calls("makeKeep")[0].args[2].colours).toEqual([]);
  dropTries();
  await askTries();
  expect(calls("makeTries")).toHaveLength(2);
  expect(calls("makeTries")[1].args).toEqual(["sheets", [82, 83]]);
  await keep();
  expect(calls("makeKeep")).toHaveLength(2);
  expect(calls("makeKeep")[1].args[2].colours).toEqual(["#654321"]);
});
