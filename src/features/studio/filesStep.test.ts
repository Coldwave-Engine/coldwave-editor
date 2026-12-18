/** Files the editor writes itself are one step of the game's undo stack (trial.ts beforeWriting). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({
  stack: [] as { kind: string; files: string[]; what?: string }[],
  at: 0,
  noted: [] as string[][],
  reset: 0,
  /** What the engine says of the next step it moves: why a rename was not taken back. */
  problem: null as string | null,
  /** The running game took the step as it runs: numbers written into its project file. */
  live: false,
}));

vi.mock("@/platform/ipc", () => {
  const done = (step: number, kind: string | null, files: string[]) => ({
    kind,
    step,
    files,
    what: host.stack[step - 1]?.what ?? null,
    undo: host.at,
    redo: host.stack.length - host.at,
    live: host.live,
    problem: host.problem,
    moved: kind === "renamed" && !host.problem ? [{ from: files[0], to: files[1] }] : [],
  });
  return {
    call: async (run: Promise<unknown>) => run,
    onIdeEvent: () => () => {},
    commands: {
      engineFilesStep: async (paths: string[]) => {
        host.noted.push(paths);
        host.stack = [...host.stack.slice(0, host.at), { kind: "files", files: paths }];
        host.at = host.stack.length;
        return host.at;
      },
      engineStepWhat: async (step: number, what: string) => {
        host.stack[step - 1]!.what = what;
        return true;
      },
      engineSteps: async () =>
        done(host.at, host.stack[host.at - 1]?.kind ?? null, host.stack[host.at - 1]?.files ?? []),
      engineTrialUndo: async () => {
        const step = host.stack[host.at - 1]!;
        host.at -= 1;
        return done(host.at + 1, step.kind, step.files);
      },
      engineTrialRedo: async () => {
        const step = host.stack[host.at]!;
        host.at += 1;
        return done(host.at, step.kind, step.files);
      },
      engineTrialChanges: async () => [],
      fsReadText: async () => "",
    },
  };
});
vi.mock("@/editor/api", () => ({ onEditorEvent: () => () => {} }));
vi.mock("./frames", () => ({ onShown: () => () => {} }));
vi.mock("./adding", () => ({ refreshInfo: async () => {} }));
vi.mock("./layout", async () => {
  const { create } = await import("zustand");
  return { useStudioLayout: create(() => ({ layout: "studio" as string | null })), composerAtHand: () => {} };
});
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  return {
    useStudio: create(() => ({ phase: "ready", project: "/game/game.toml", step: 90, scene: "demo.toml" })),
    refreshGame: async () => {},
    resetGame: async () => void host.reset++,
    beginComparison: async () => null,
  };
});

import { beforeWriting, moveStep, onFilesStep, useTrial } from "./trial";
import { isOwnContent } from "./tweaks";
import { sayRefusalsWith } from "./unwritable";

beforeEach(() => {
  host.stack = [];
  host.at = 0;
  host.noted = [];
  host.reset = 0;
  host.problem = null;
  host.live = false;
  useTrial.setState({ undo: 0, redo: 0, busy: false, decisions: [], asking: null, problem: null });
});

describe("files the editor writes, as one step", () => {
  it("are noted before they are written, and ⌘Z can then take them back", async () => {
    const step = await beforeWriting(["art/spitter.png", "art/spitter.png.from.toml"]);
    expect(step).toBe(1);
    expect(host.noted).toEqual([["art/spitter.png", "art/spitter.png.from.toml"]]);
    expect(useTrial.getState().undo).toBe(1);
  });

  it("undone and redone: the listeners hear it, and the game loads again only for a .toml among them", async () => {
    const heard: [readonly string[], boolean][] = [];
    const off = onFilesStep((files, undone) => heard.push([files, undone]));
    await beforeWriting(["art/spitter.png"]);
    await moveStep("undo", true);
    expect(heard).toEqual([[["art/spitter.png"], true]]);
    expect(host.reset).toBe(0);
    expect(useTrial.getState().decisions.at(-1)).toMatchObject({ kind: "fileBack", files: ["art/spitter.png"] });

    await moveStep("redo");
    expect(heard.at(-1)).toEqual([["art/spitter.png"], false]);

    await beforeWriting(["game.toml", "art/spitter.png.from.toml"]);
    await moveStep("undo", true);
    expect(host.reset).toBe(1);
    off();
    await moveStep("redo");
    expect(heard).toHaveLength(3);
  });

  it("numbers of the project file the running game took as it runs do not load it again", async () => {
    // The host names the step "tuning" when it writes the numbers; here it is a step of game.toml.
    await beforeWriting(["game.toml"]);
    host.live = true;
    await moveStep("undo");
    // The watcher's report of the file is of our own text: no reset follows it either.
    expect(await isOwnContent("/game/game.toml")).toBe(true);
    await moveStep("redo");
    expect(host.reset).toBe(0);
    host.live = false;
    await moveStep("undo");
    expect(host.reset).toBe(1);
  });

  it("undone and redone, a step is named by what it did: a Remove is not an Add, a rename is a rename", async () => {
    const last = () => useTrial.getState().decisions.at(-1);
    // Remove wind.luau, as gameFile.ts notes it; ⌘Z puts the file back.
    await beforeWriting(["wind.luau", "game.toml"], "removed");
    await moveStep("undo");
    expect(last()).toMatchObject({ kind: "fileBack", did: "removed", files: ["wind.luau", "game.toml"] });
    await moveStep("redo");
    expect(last()).toMatchObject({ kind: "fileAgain", did: "removed" });
    // Files written for nobody said what.
    await beforeWriting(["art/spitter.png"]);
    await moveStep("undo");
    expect(last()).toMatchObject({ kind: "fileBack", did: "written" });
    // A rename on top of the stack: ⌘Z takes it at once (it is no decision to ask about) and names it.
    host.stack = [{ kind: "renamed", files: ["wind.luau", "gust.luau", "game.toml"] }];
    host.at = 1;
    useTrial.setState({ undo: 1, redo: 0 });
    await moveStep("undo");
    expect(useTrial.getState().asking).toBeNull();
    expect(host.at).toBe(0);
    expect(last()).toMatchObject({ kind: "fileBack", did: "renamed", files: ["wind.luau", "gust.luau", "game.toml"] });
    await moveStep("redo");
    expect(last()).toMatchObject({ kind: "fileAgain", did: "renamed" });
  });

  it("a rename the engine does not take back says why, names no undo, and the next ⌘Z takes the step under it", async () => {
    await beforeWriting(["art/spitter.png"]);
    host.stack = [...host.stack, { kind: "renamed", files: ["wind.luau", "gust.luau", "game.toml"] }];
    host.at = 2;
    useTrial.setState({ undo: 2, redo: 0 });
    const heard: boolean[] = [];
    const off = onFilesStep((_, undone) => heard.push(undone));
    const said: { props: { title: string; children: string } }[] = [];
    sayRefusalsWith(({ what }) => void said.push(what as (typeof said)[number]));
    // As r185 refuses it (E0470): a file was written since the rename, and nothing is changed.
    host.problem =
      "The rename was not taken back, and no file was changed. E0470: game.toml has changed since the rename";
    await moveStep("undo");
    expect(useTrial.getState()).toMatchObject({ problem: host.problem, undo: 1, redo: 1, asking: null });
    // Nothing was undone: the rail does not say a rename was, and no file is read again.
    expect(useTrial.getState().decisions).toEqual([]);
    expect(heard).toEqual([]);
    // The dock says so, short, with the engine's words behind it.
    expect(said.map((one) => one.props)).toMatchObject([
      { title: host.problem, children: "Not undone: the rename stays" },
    ]);
    // Not stuck: the next ⌘Z takes the step under it, in one press.
    host.problem = null;
    await moveStep("undo");
    expect(host.at).toBe(0);
    expect(useTrial.getState().decisions.at(-1)).toMatchObject({ kind: "fileBack", files: ["art/spitter.png"] });
    expect(useTrial.getState().problem).toBeNull();
    expect(said).toHaveLength(1);
    sayRefusalsWith(null);
    off();
  });
});
