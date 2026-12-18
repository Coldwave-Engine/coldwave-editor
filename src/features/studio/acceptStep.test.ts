/** Accept is one step of the game's undo stack: the run's file and its pictures, noted before it writes. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({
  noted: [] as string[][],
  refuses: false,
  text: "" as string | null,
  /** What the Accept answers: the run it wrote and how many pictures. */
  wrote: { run: "game.toml", shots: 2 } as { run: string; shots: number; held?: string[] } | null,
  tested: [] as (string | null)[],

  took: [] as boolean[],
  order: [] as string[],
  /** The text files of the game as accepted before, and whether the Accept leaves its list where it is looked for. */
  keptBefore: [] as string[],
  /** The text files an earlier Accept set aside (`game.before`). */
  asideBefore: [] as string[],
  keeps: true,
  accepted: false,
  /** Another run that still differs after the Accept, told of next. */
  otherFails: false,
}));

vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: {
    fsReadText: async (path: string) => {
      if (path.endsWith("/manifest.json")) {
        if (!host.accepted || !host.keeps) throw new Error("no such file");
        return "{}";
      }
      host.order.push(`read ${path}`);
      if (host.text === null) throw new Error("no such file");
      return host.text;
    },
    fsReadDir: async (path: string) => {
      if (path.endsWith("/.frost/accepted/game.before/files") && host.asideBefore.length > 0)
        return host.asideBefore.map((name) => ({ name, path: `${path}/${name}`, kind: "file" }));
      if (!path.endsWith("/.frost/accepted/game/files") || host.keptBefore.length === 0)
        throw new Error("no such folder");
      return [
        ...host.keptBefore.map((name) => ({ name, path: `${path}/${name}`, kind: "file" })),
        { name: "more", path: `${path}/more`, kind: "dir" },
      ];
    },
  },
}));
const looked = vi.hoisted(() => vi.fn(async (_id: string, _arg?: unknown) => true));
vi.mock("@/platform/actions", () => ({ executeAction: looked }));
vi.mock("./trial", async () => {
  const { create } = await import("zustand");
  const useTrial = create(() => ({ undo: 0 }));
  return {
    useTrial,
    beforeWriting: async (paths: string[]) => {
      host.order.push("note");
      if (host.refuses) throw new Error("not trusted");
      host.noted.push(paths);
      useTrial.setState({ undo: useTrial.getState().undo + 1 });
      return useTrial.getState().undo;
    },
    onFilesStep: () => () => {},
  };
});
vi.mock("./gameTest", async () => {
  const { create } = await import("zustand");
  const useGameTest = create(() => ({ result: null as unknown }));
  return {
    useGameTest,
    testGame: async (accept: string | null = null, take = false) => {
      host.order.push("accept");
      host.took.push(take);
      host.tested.push(accept);
      host.accepted = host.wrote !== null;
      const told = host.otherFails
        ? { passed: false, run: "tests/jump.toml", own: false, accepted: host.wrote }
        : { passed: true, accepted: host.wrote };
      useGameTest.setState({ result: host.wrote ? told : null });
    },
    testAfterUndo: () => {},
    shownTest: () => null,
  };
});
vi.mock("./dock", async () => {
  const { create } = await import("zustand");
  return { useDock: create(() => ({ panel: null as string | null })) };
});
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  return { useStudio: create(() => ({ project: "/game/game.toml" })) };
});

import { acceptRun, acceptedPlace, lookAtHeld, shotFiles, takePictures, useAccepted } from "./acceptStep";
import { useDock } from "./dock";
import { useTrial } from "./trial";

beforeEach(() => {
  host.noted = [];
  host.refuses = false;
  host.text = 'scene = "demo.toml"\nshots = [{ name = "title", step = 60 }, { name = "mid-level", step = 1960 }]\n';
  host.wrote = { run: "game.toml", shots: 2 };
  host.tested = [];
  host.took = [];
  host.order = [];
  host.keptBefore = [];
  host.asideBefore = [];
  host.keeps = true;
  host.accepted = false;
  host.otherFails = false;
  useDock.setState({ panel: null });
  useTrial.setState({ undo: 0 });
  useAccepted.setState({ step: null, run: null, shots: 0 });
});

describe("the pictures a run keeps", () => {
  it("are shots/NAME.png beside the run's file, one for each shot it names", () => {
    const text = 'title = "x"\nshots = [{ name = "title", step = 60 }, { step = 9, name = "mid-level" }]\nseed = 1\n';
    expect(shotFiles("game.toml", text)).toEqual(["shots/title.png", "shots/mid-level.png"]);
    expect(shotFiles("tests/jump.toml", text)).toEqual(["tests/shots/title.png", "tests/shots/mid-level.png"]);
  });

  it("are read over several lines, past a comment, and from tables of their own", () => {
    const lines =
      'shots = [\n  { name = "a", step = 1 }, # the title\n  { name = "b", step = 2 },\n]\nname = "not-a-shot"\n';
    expect(shotFiles("game.toml", lines)).toEqual(["shots/a.png", "shots/b.png"]);
    const tables = '[[shots]]\nname = "a"\nstep = 1\n\n[[shots]]\nstep = 2\nname = "b"\n\n[tuning]\nname = "c"\n';
    expect(shotFiles("game.toml", tables)).toEqual(["shots/a.png", "shots/b.png"]);
  });

  it("are none for a run that names none, and a name that is not a file's is left out", () => {
    expect(shotFiles("game.toml", 'scene = "demo.toml"\n# shots = [{ name = "old", step = 1 }]\n')).toEqual([]);
    expect(shotFiles("game.toml", 'shots = [{ name = "../x", step = 1 }, { name = "ok_1", step = 2 }]\n')).toEqual([
      "shots/ok_1.png",
    ]);
  });
});

describe("Accept", () => {
  it("opens each changed picture as the frame now, then the kept one, then what changed", async () => {
    host.wrote = { run: "game.toml", shots: 0, held: ["shots/mid.png", "shots/end.png"] };
    await acceptRun("game.toml");
    await lookAtHeld();
    const list = ["mid", "end"].flatMap((name) => [`${name}.new.png`, `${name}.png`, `${name}.diff.png`]);
    const paths = list.map((name) => `shots/${name}`);
    expect(looked).toHaveBeenLastCalledWith("studio.assets.open", { path: "shots/mid.new.png", list: paths });
  });

  it("never takes the kept pictures that changed: only the second press does, and only while some are held", async () => {
    host.wrote = { run: "game.toml", shots: 0, held: ["shots/title.png"] };
    await acceptRun("game.toml");
    expect(host.took).toEqual([false]);
    await takePictures();
    expect(host.tested).toEqual(["game.toml", "game.toml"]);
    expect(host.took).toEqual([false, true]);
    // Taken: nothing is held any more, and another press does nothing.
    host.wrote = { run: "game.toml", shots: 1, held: [] };
    await acceptRun("game.toml");
    await takePictures();
    expect(host.took).toEqual([false, true, false]);
  });

  it("notes the run's file and its pictures as one step before the engine writes them", async () => {
    await acceptRun("game.toml");
    expect(host.order).toEqual(["read /game/game.toml", "note", "accept"]);
    // The game as accepted is not there yet, nor is .frost: that folder is noted whole, so Undo
    // takes it away again with every copy the engine names as it writes it.
    // Beside each picture stands what the engine writes when it changed (what changed, the frame now).
    const beside = [
      "shots/title.diff.png",
      "shots/title.new.png",
      "shots/mid-level.diff.png",
      "shots/mid-level.new.png",
    ];
    expect(host.noted).toEqual([["game.toml", "shots/title.png", "shots/mid-level.png", ...beside, ".frost/"]]);
    expect(host.tested).toEqual(["game.toml"]);
    // Undo would put all of it back: said so.
    expect(useAccepted.getState()).toMatchObject({ step: 1, run: "game.toml", shots: 2 });
  });

  it("opens the Tests panel when another run still differs after it, and not when all pass", async () => {
    await acceptRun("game.toml");
    expect(useDock.getState().panel).toBeNull();
    host.otherFails = true;
    await acceptRun("game.toml");
    expect(useDock.getState().panel).toBe("tests");
  });

  it("notes the game as accepted before, its list and each text file kept, beside the run's file", async () => {
    expect(acceptedPlace("game.toml")).toBe(".frost/accepted/game");
    expect(acceptedPlace("tests/sub/jump.toml")).toBe("tests/sub/.frost/accepted/jump");
    host.keptBefore = ["0-game.toml", "1-court.toml"];
    await acceptRun("game.toml");
    // And where the engine sets that game aside when it accepts over it: not there yet, noted all the same.
    expect(host.noted[0]!.slice(7)).toEqual([
      ".frost/accepted/game/manifest.json",
      ".frost/accepted/game/files/0-game.toml",
      ".frost/accepted/game/files/1-court.toml",
      ".frost/accepted/game.before/manifest.json",
      ".frost/accepted/game.before/files/0-game.toml",
      ".frost/accepted/game.before/files/1-court.toml",
    ]);
    expect(useAccepted.getState().step).toBe(1);
    // A third Accept: what the second set aside is written over, a file of it the game no longer has among them.
    host.noted = [];
    host.asideBefore = ["0-game.toml", "1-old.toml"];
    await acceptRun("game.toml");
    expect(host.noted[0]!.slice(10)).toEqual([
      ".frost/accepted/game.before/manifest.json",
      ".frost/accepted/game.before/files/0-game.toml",
      ".frost/accepted/game.before/files/1-court.toml",
      ".frost/accepted/game.before/files/1-old.toml",
    ]);
  });

  it("promises no undo when the game as accepted is not where it was noted", async () => {
    host.keeps = false;
    await acceptRun("game.toml");
    expect(host.tested).toEqual(["game.toml"]);
    expect(useAccepted.getState().step).toBeNull();
  });

  it("promises no undo when the step could not be noted, and accepts all the same", async () => {
    host.refuses = true;
    await acceptRun("game.toml");
    expect(host.tested).toEqual(["game.toml"]);
    expect(useAccepted.getState().step).toBeNull();
  });

  it("promises no undo when the Accept wrote nothing, or more pictures than were noted", async () => {
    host.wrote = null;
    await acceptRun("game.toml");
    expect(useAccepted.getState().step).toBeNull();
    host.wrote = { run: "game.toml", shots: 3 };
    await acceptRun("game.toml");
    expect(useAccepted.getState().step).toBeNull();
  });

  it("is what Undo takes back only while it is the last step", async () => {
    await acceptRun("game.toml");
    expect(useAccepted.getState().step).toBe(1);
    // Another step after it: Undo would take that one back first.
    useTrial.setState({ undo: 2 });
    expect(useAccepted.getState().step).toBeNull();
    // Undone: nothing of it is left to take back.
    await acceptRun("game.toml");
    useTrial.setState({ undo: useTrial.getState().undo - 1 });
    expect(useAccepted.getState().step).toBeNull();
  });
});
