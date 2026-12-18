/** A file of the game renamed and removed through the door (gameFile.ts): what is asked, in which order, and what the window then does. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({
  sent: [] as string[],
  answer: (() => null) as (method: string, args: unknown[]) => unknown,
  notes: [] as { level: string; title: string; body?: string; actions?: { label: string; run: () => void }[] }[],
  /** What the dock said and let pass (passingNote.tsx): a rename's or a remove's word is never a balloon that stays. */
  passed: [] as { title: string; body?: string; action?: { label: string; run: () => void } }[],
  closed: [] as string[],
  opened: [] as string[],
  /** What gameFile.ts asked to be told of a rename moved by undo or redo. */
  onRename: [] as ((moved: { from: string; to: string }[], loaded: boolean) => Promise<void> | void)[],
  /** The files on trial (an agent's changes) as the window last asked. */
  onTrial: [] as string[],
  kept: [] as unknown[],
}));

vi.mock("@/platform/ipc", () => ({
  call: async (got: Promise<unknown>) => got,
  commands: new Proxy(
    {},
    {
      get:
        (_, method: string) =>
        async (...args: unknown[]) => {
          host.sent.push(method);
          const said = host.answer(method, args);
          if (method === "engineTrialKeep") host.kept.push(args[0]);
          if (said instanceof Error) throw said;
          return said;
        },
    },
  ),
}));
vi.mock("@/platform/keymap", () => ({ shortcutLabel: () => "⌘Z" }));
vi.mock("@/editor/core/controller", async () => {
  const { create } = await import("zustand");
  return { useEditorStatus: create(() => ({ status: { path: "/game/common.toml" } as { path: string } | null })) };
});
vi.mock("@/platform/actions", () => ({ executeAction: async () => true }));
vi.mock("@/workbench/contributions", () => ({
  notifications: () => ({ notify: (note: (typeof host.notes)[number]) => void host.notes.push(note) }),
  editorService: () => ({
    closePath: async (path: string) => void host.closed.push(path),
    openFile: async (path: string) => void host.opened.push(path),
  }),
}));
vi.mock("./passingNote", () => ({
  passingNote: (said: (typeof host.passed)[number]) => void host.passed.push(said),
}));
vi.mock("./adding", () => ({ refreshInfo: async () => void host.sent.push("(info)") }));
vi.mock("./layout", async () => {
  const { create } = await import("zustand");
  return { useStudioLayout: create(() => ({ layout: "code" as string | null })), setStudioLayout: () => {} };
});
vi.mock("./library", async () => {
  const { create } = await import("zustand");
  const useLibrary = create(() => ({ picked: null as string | null }));
  return {
    useLibrary,
    pickFile: (picked: string | null) => useLibrary.setState({ picked }),
    loadLibrary: async () => void host.sent.push("(library)"),
  };
});
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  return {
    useStudio: create(() => ({ phase: "ready", project: "/game/game.toml" })),
    resetGame: async () => void host.sent.push("(reset)"),
  };
});
vi.mock("./trial", () => ({
  useTrial: { getState: () => ({ changes: host.onTrial.map((path) => ({ path })) }) },
  beforeWriting: async (paths: string[]) => void host.sent.push(`(step ${paths.join(" ")})`),
  refreshSteps: async () => void host.sent.push("(steps)"),
  onRenameStep: (listener: (typeof host.onRename)[number]) => void host.onRename.push(listener),
}));

import { useEditorStatus } from "@/editor/core/controller";
import {
  fileAtHand,
  holdsIt,
  namedHow,
  projectFileName,
  removeFile,
  renameAgain,
  renameFile,
  takeRenameBack,
} from "./gameFile";

beforeEach(() => {
  host.sent = [];
  host.notes = [];
  host.passed = [];
  host.closed = [];
  host.opened = [];
  host.answer = () => null;
  host.onTrial = [];
  host.kept = [];
});

const renamed = (more: object) => ({
  from: "common.toml",
  to: "shared.toml",
  rewrote: [{ file: "game.toml", line: 10, was: "common.toml", now: "shared.toml" }],
  left: [],
  moved: [{ from: "common.toml", to: "shared.toml" }],
  change: 1,
  dry: false,
  reloaded: true,
  problem: null,
  ...more,
});

describe("a file of the game, through the door", () => {
  it("knows the project file by its name, and the file at hand as the one in front in Code", () => {
    expect(projectFileName()).toBe("game.toml");
    expect(fileAtHand()).toBe("common.toml");
  });

  it("takes a place for one that holds a file unless it is a list of the project file", () => {
    const at = (path: string, text: string) => ({ path, line: 1, column: 1, text });
    expect(holdsIt(at("game.toml", 'scenes = ["common.toml"]'), "game.toml")).toBe(false);
    // The scene the game starts in, and any other file: the engine refuses (E0446).
    expect(holdsIt(at("game.toml", 'scene = "demo.toml"'), "game.toml")).toBe(true);
    expect(holdsIt(at("demo.luau", 'local kit = library("lib/kit.luau")'), "game.toml")).toBe(true);
    // The run the game's test plays (r185 refuses: "named by game.toml:90"); a list's own line of several.
    expect(holdsIt(at("game.toml", 'recording = "run.toml"'), "game.toml")).toBe(true);
    expect(holdsIt(at("game.toml", '    "room3.toml",'), "game.toml")).toBe(false);
  });

  it("renames, then brings the window to it: the tab in front under the new name, the game started again, a note that takes it back", async () => {
    host.answer = (method) => (method === "engineProjectRename" ? renamed({}) : null);
    expect(await renameFile("common.toml", "shared.toml", false)).toBeNull();
    // The rename is a step on the host's stack: the window's Undo and Redo are asked again.
    expect(host.sent).toEqual(["engineProjectRename", "(reset)", "(info)", "(library)", "(steps)"]);
    expect(host.closed).toEqual(["/game/common.toml"]);
    expect(host.opened).toEqual(["/game/shared.toml"]);
    // Said in the dock for its seconds, not a balloon over the conversation.
    expect(host.notes).toEqual([]);
    const note = host.passed[0]!;
    expect(note.title).toBe("Renamed common.toml to shared.toml");
    expect(note.body).toBe("1 name written over. The game was loaded again from its files: it is at step 0.");
    expect(note.action?.label).toBe("Take the rename back");
  });

  it("does not start again a game that no longer loads, and says why in the engine's words", async () => {
    const problem = 'E0302 demo.luau line 3: there is no library named "lib/kit.luau".';
    host.answer = () =>
      renamed({
        reloaded: false,
        problem,
        left: [{ file: "demo.luau", line: 3, text: "…", why: "a name made as the script runs" }],
      });
    expect(await renameFile("common.toml", "shared.toml", true)).toBeNull();
    expect(host.sent).toEqual(["engineProjectRename", "(info)", "(library)", "(steps)"]);
    expect(host.passed[0]!.body).toBe(
      "1 name written over. 1 place left as it is. The game does not load from its files as they are now: it runs on as it was.",
    );
    // Why the game did not load stays a note of its own until it is read.
    expect(host.notes[0]).toMatchObject({ level: "warning", title: "The game did not load again", body: problem });
  });

  it("says a refused rename in the engine's words, an older engine in the editor's, and changes nothing", async () => {
    host.answer = () => new Error('E0463: a file "demo.toml" is there already, and a rename writes over nothing.');
    expect(await renameFile("common.toml", "demo.toml", false)).toMatch(/^E0463: a file "demo.toml" is there already/);
    host.answer = () => new Error('E0412: there is no command or method named "project.rename".');
    expect(await renameFile("common.toml", "shared.toml", false)).toBe(
      "This engine is from before it could do this. A newer engine can.",
    );
    expect(host.sent).toEqual(["engineProjectRename", "engineProjectRename"]);
    expect(host.notes).toEqual([]);
    expect(host.passed).toEqual([]);
  });

  it("takes a rename back by its number, and offers to make it again", async () => {
    host.answer = () => ({
      change: 1,
      from: "common.toml",
      to: "shared.toml",
      wrote: ["game.toml"],
      moved: [{ from: "shared.toml", to: "common.toml" }],
      reloaded: true,
      problem: null,
    });
    await takeRenameBack(1);
    // The host moved the rename's step with it: Undo and Redo are asked again.
    expect(host.sent).toEqual(["engineProjectUndo", "(reset)", "(info)", "(library)", "(steps)"]);
    expect(host.passed[0]).toMatchObject({ title: "common.toml has its name back" });
    expect(host.passed[0]!.action?.label).toBe("Rename it again");
    expect(host.notes).toEqual([]);
  });

  it("makes a rename again by its number, and asks the host's stack again", async () => {
    host.answer = () => ({
      change: 1,
      from: "common.toml",
      to: "shared.toml",
      wrote: ["game.toml"],
      moved: [{ from: "common.toml", to: "shared.toml" }],
      reloaded: true,
      problem: null,
    });
    await renameAgain(1);
    expect(host.sent).toEqual(["engineProjectRedo", "(reset)", "(info)", "(library)", "(steps)"]);
    expect(host.passed[0]).toMatchObject({ title: "Renamed common.toml to shared.toml again" });
  });

  it("follows a rename that Undo took back: the tab under the name it had goes, the file in front is opened by its name now", async () => {
    expect(host.onRename).toHaveLength(1);
    // Renamed common.toml to shared.toml, then Undo: the file in front is shared.toml, and it is common.toml again.
    useEditorStatus.setState({ status: { path: "/game/shared.toml" } as never });
    await host.onRename[0]!([{ from: "shared.toml", to: "common.toml" }], true);
    expect(host.closed).toEqual(["/game/shared.toml"]);
    expect(host.opened).toEqual(["/game/common.toml"]);
    expect(host.sent).toEqual(["(reset)", "(info)", "(library)"]);
    // A step that changed nothing moved no file: no tab is touched and the game is not loaded again.
    host.sent = [];
    host.closed = [];
    await host.onRename[0]!([], false);
    expect(host.closed).toEqual([]);
    expect(host.sent).toEqual(["(info)", "(library)"]);
    useEditorStatus.setState({ status: { path: "/game/common.toml" } as never });
  });

  it("notes the step before the engine removes anything, and loads the game again only when the project file listed the file", async () => {
    host.answer = () => ({ file: "sounds/old.wav", project: "game.toml", unlisted: [], wrote: [] });
    expect(await removeFile("sounds/old.wav")).toBeNull();
    expect(host.sent).toEqual(["(step sounds/old.wav game.toml)", "engineProjectRemove", "(info)", "(library)"]);
    expect(host.passed[0]).toEqual({ title: "Removed sounds/old.wav from the game", body: "Undo (⌘Z) puts it back." });
    expect(host.notes).toEqual([]);

    host.sent = [];
    host.answer = () => ({
      file: "common.toml",
      project: "game.toml",
      unlisted: ["scenes"],
      wrote: [{ path: "game.toml", sha256: "7bd4" }],
    });
    expect(await removeFile("common.toml")).toBeNull();
    expect(host.sent).toEqual([
      "(step common.toml game.toml)",
      "engineProjectRemove",
      "(reset)",
      "(info)",
      "(library)",
    ]);
    expect(host.closed).toContain("/game/common.toml");
  });

  it("takes the noted step off again when the engine refuses, and says its words", async () => {
    const refusal =
      "E0446: nothing was removed: `demo.toml` is named by game.toml:7: removing it would leave that pointing at nothing. project.refs lists each place.";
    host.answer = (method) => (method === "engineProjectRemove" ? new Error(refusal) : null);
    expect(await removeFile("demo.toml")).toBe(refusal);
    // The engine is asked where the file is named, to know whether only made names stand in the way.
    expect(host.sent).toEqual([
      "(step demo.toml game.toml)",
      "engineProjectRemove",
      "engineProjectRefs",
      "engineTrialUndo",
      "(steps)",
    ]);
    expect(host.notes).toEqual([]);
  });

  // What engine r185 answers for Ballast, whose script loads its rooms by `scene.load(ROOMS[n])`:
  // project.refs lists those calls, followed false, for every .toml of the game, and
  // project.remove refuses (E0446) a file they alone "name".
  const made = (line: number, text: string) => ({ path: "main.luau", line, column: 24, text, followed: false });
  const MAYBE = [made(446, "scene.load(ROOMS[state.room])"), made(450, "scene.load(ROOMS[1])")];
  const REFUSED =
    "E0446: nothing was removed: `walk_saved.toml` is named by main.luau:446 (a name made as the script runs), main.luau:450 (a name made as the script runs)";

  it("tells a name made as the script runs from a place that names the file", () => {
    const recording = { path: "game.toml", line: 90, column: 14, text: 'recording = "run.toml"', followed: true };
    const listed = { path: "game.toml", line: 24, column: 11, text: 'scenes = ["room2.toml"]', followed: true };
    expect(namedHow(MAYBE, "game.toml")).toMatchObject({ certain: [], holding: [], listed: 0, maybe: MAYBE });
    expect(namedHow([recording, ...MAYBE], "game.toml")).toMatchObject({ holding: [recording], listed: 0 });
    expect(namedHow([listed, ...MAYBE], "game.toml")).toMatchObject({ holding: [], listed: 1, maybe: MAYBE });
  });

  it("removes a file that only a made name may load itself, in the step noted, when the engine refuses it", async () => {
    host.answer = (method) =>
      method === "engineProjectRemove"
        ? new Error(REFUSED)
        : method === "engineProjectRefs"
          ? { file: "walk_saved.toml", refs: MAYBE, read: "text", columns: "utf16" }
          : null;
    expect(await removeFile("walk_saved.toml")).toBeNull();
    expect(host.sent).toEqual([
      "(step walk_saved.toml game.toml)",
      "engineProjectRemove",
      "engineProjectRefs",
      "fsDelete",
      "engineTrialKeep",
      "(info)",
      "(library)",
    ]);
    // The person's own Remove is theirs: the kept copy lets the file go too, and it is never a change on trial.
    expect(host.kept).toEqual([["/game/walk_saved.toml"]]);
    expect(host.passed[0]).toMatchObject({ title: "Removed walk_saved.toml from the game" });
    // A file an agent's change was on trial for stays that change's to decide: the kept copy is left.
    host.sent = [];
    host.kept = [];
    host.onTrial = ["walk_saved.toml"];
    expect(await removeFile("walk_saved.toml")).toBeNull();
    expect(host.sent).toContain("fsDelete");
    expect(host.kept).toEqual([]);
  });

  it("still refuses, in the engine's words, a file that something names for certain beside the made names", async () => {
    const recording = { path: "game.toml", line: 90, column: 14, text: 'recording = "run.toml"', followed: true };
    host.answer = (method) =>
      method === "engineProjectRemove"
        ? new Error(REFUSED)
        : method === "engineProjectRefs"
          ? { file: "run.toml", refs: [recording, ...MAYBE], read: "text", columns: "utf16" }
          : null;
    expect(await removeFile("run.toml")).toBe(REFUSED);
    expect(host.sent).not.toContain("fsDelete");
    expect(host.sent.slice(-2)).toEqual(["engineTrialUndo", "(steps)"]);
  });
});
