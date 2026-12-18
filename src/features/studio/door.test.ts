import { beforeEach, describe, expect, it, vi } from "vitest";

const sent: { method: string; args: unknown[] }[] = [];
let answer: (method: string, args: unknown[]) => unknown = () => null;

vi.mock("@/platform/ipc", () => ({
  call: async (got: Promise<unknown>) => got,
  commands: new Proxy(
    {},
    {
      get:
        (_, method: string) =>
        async (...args: unknown[]) => {
          sent.push({ method, args });
          const said = answer(method, args);
          if (said instanceof Error) throw said;
          return said;
        },
    },
  ),
}));

import {
  countsText,
  engineLacks,
  focusUi,
  keepChange,
  forgetStep,
  keepFiles,
  nextUndo,
  projectRefs,
  putBackChange,
  putBackFiles,
  readTuning,
  readUiTree,
  redoProjectChange,
  removeProjectFile,
  renameProjectFile,
  setTuning,
  steps,
  trialCounts,
  trialText,
  undoProjectChange,
  writeTuning,
} from "./door";

beforeEach(() => {
  sent.length = 0;
  answer = () => null;
});

describe("the door's accessors", () => {
  it("read, set and write the numbers a game is tuned by", async () => {
    const jump = { name: "jump", value: 320, default: 280, min: 100, max: 500, step: 20, file: 280, line: 7, setAt: 3 };
    answer = (method) =>
      method === "engineTuning"
        ? [jump]
        : method === "engineTuningSet"
          ? { name: "jump", value: 320, step: 3, applies: "Now." }
          : { step: 4, file: "game.toml", wrote: [{ name: "jump", was: 280, now: 320, line: 7 }] };
    expect(await readTuning()).toEqual([jump]);
    expect((await setTuning("jump", 320)).step).toBe(3);
    expect((await writeTuning()).wrote[0]?.was).toBe(280);
    await writeTuning(["jump"]);
    expect(sent).toEqual([
      { method: "engineTuning", args: [] },
      { method: "engineTuningSet", args: ["jump", 320] },
      { method: "engineTuningWrite", args: [null] },
      { method: "engineTuningWrite", args: [["jump"]] },
    ]);
  });

  it("read the interface as the engine lays it out and give a node the focus", async () => {
    // As the engine answers ui.tree for a menu of two buttons.
    const tree = {
      focus: "start",
      modal: null,
      step: 5,
      nodes: [
        {
          entity: "e1.0",
          name: "menu",
          parent: null,
          kind: "box",
          x: 0,
          y: 0,
          w: 200,
          h: 120,
          shown: true,
          off: false,
          locked: false,
          text: null,
          value: null,
        },
        {
          entity: "e9.0",
          name: "quit",
          parent: "e1.0",
          kind: "button",
          x: 0,
          y: 11,
          w: 100,
          h: 30,
          shown: true,
          off: false,
          locked: false,
          text: "Quit",
          value: null,
        },
      ],
    };
    answer = (method) => (method === "engineRead" ? JSON.stringify(tree) : { step: 5, focus: "quit" });
    const read = await readUiTree();
    expect(read.focus).toBe("start");
    expect(read.nodes.map((node) => [node.name, node.kind, node.parent])).toEqual([
      ["menu", "box", null],
      ["quit", "button", "e1.0"],
    ]);
    expect(await focusUi("quit")).toEqual({ step: 5, focus: "quit" });
    expect(sent).toEqual([
      { method: "engineRead", args: ["ui.tree", "{}"] },
      { method: "engineUiFocus", args: ["quit"] },
    ]);
  });

  it("read a file on trial before and after, and every file's counts", async () => {
    const text = {
      path: "demo.luau",
      kind: "changed",
      text: true,
      before: "a\n",
      after: "b\nc\n",
      added: 2,
      removed: 1,
    };
    const counts = [
      { path: "art/hero.png", kind: "changed", added: null, removed: null },
      { path: "demo.luau", kind: "changed", added: 2, removed: 1 },
    ];
    answer = (method) => (method === "engineTrialText" ? text : counts);
    expect(await trialText("demo.luau")).toEqual(text);
    expect((await trialCounts()).map(countsText)).toEqual([null, "+2 −1"]);
    // As the frame writes them: a side with no lines is left out.
    expect(countsText({ added: 2, removed: 0 })).toBe("+2");
    expect(countsText({ added: 0, removed: 3 })).toBe("−3");
    expect(countsText({ added: 0, removed: 0 })).toBe("+0 −0");
    expect(sent).toEqual([
      { method: "engineTrialText", args: ["demo.luau"] },
      { method: "engineTrialCounts", args: [] },
    ]);
  });

  it("put files back and keep them one by one, each a step, and say what Undo would take back", async () => {
    const back = { step: 4, files: [{ path: "notes.txt", kind: "added" }] };
    const kept = { step: 5, files: [{ path: "art/hero.png", kind: "changed" }] };
    answer = (method) =>
      method === "engineTrialDiscardFiles"
        ? back
        : method === "engineTrialKeepFiles"
          ? kept
          : { kind: "kept", step: 5, files: ["art/hero.png"], undo: 2, redo: 0, live: false };
    const paths = Object.freeze(["notes.txt"]);
    expect(await putBackFiles(paths)).toEqual(back);
    expect(await keepFiles(["art/hero.png"])).toEqual(kept);
    expect(await nextUndo()).toEqual({ step: 5, kind: "kept", files: ["art/hero.png"], undo: 2, what: null });
    expect(sent).toEqual([
      { method: "engineTrialDiscardFiles", args: [["notes.txt"]] },
      { method: "engineTrialKeepFiles", args: [["art/hero.png"]] },
      { method: "engineSteps", args: [] },
    ]);
    // One change of a file, as the diff has it (its lines taken out as text) or as numbers.
    answer = () => ({ step: 6, files: [{ path: "main.luau", kind: "changed" }] });
    const hunk = { at: 3, added: 1, was: 3, removed: ["local UP = 1"] };
    expect((await putBackChange("main.luau", hunk)).step).toBe(6);
    await keepChange("main.luau", { at: 1, added: 2, was: 1, removed: 0 });
    expect(sent.slice(-2)).toEqual([
      { method: "engineTrialDiscardChange", args: ["main.luau", { at: 3, added: 1, was: 3, removed: 1 }] },
      { method: "engineTrialKeepChange", args: ["main.luau", { at: 1, added: 2, was: 1, removed: 0 }] },
    ]);
    // The whole stack, and a step that wrote nothing taken off it.
    const listed = [
      { step: 5, kind: "kept", files: ["art/hero.png"], undone: false, fromTop: 0 },
      { step: 4, kind: "renamed", files: ["a.luau", "b.luau", "game.toml"], undone: false, fromTop: 1 },
    ];
    answer = (method) => (method === "engineStepsList" ? listed : true);
    expect((await steps()).find((one) => one.step === 4)?.fromTop).toBe(1);
    expect(await forgetStep(5)).toBe(true);
    expect(sent.slice(-2)).toEqual([
      { method: "engineStepsList", args: [] },
      { method: "engineStepForget", args: [5] },
    ]);
    // Nothing to undo: no step is named.
    answer = () => ({ kind: null, step: 0, files: [], undo: 0, redo: 1, live: false });
    expect(await nextUndo()).toBeNull();
  });

  it("ask where a file is named, remove it, rename it and take the rename back", async () => {
    const renamed = {
      from: "art/hero.png",
      to: "art/knight.png",
      rewrote: [{ file: "demo.toml", line: 12, was: "art/hero.png", now: "art/knight.png" }],
      left: [],
      moved: [{ from: "art/hero.png", to: "art/knight.png" }],
      change: 2,
      dry: false,
      reloaded: true,
      problem: null,
    };
    const change = {
      change: 2,
      from: "art/hero.png",
      to: "art/knight.png",
      wrote: ["demo.toml"],
      moved: [],
      reloaded: true,
      problem: null,
    };
    answer = (method) =>
      method === "engineProjectRefs"
        ? { file: "art/hero.png", refs: [], read: "text", columns: "utf16" }
        : method === "engineProjectRemove"
          ? { file: "old.png", project: "game.toml", unlisted: ["images"], wrote: [] }
          : method === "engineProjectRename"
            ? renamed
            : change;
    expect((await projectRefs("art/hero.png")).columns).toBe("utf16");
    expect((await removeProjectFile("old.png")).unlisted).toEqual(["images"]);
    expect((await renameProjectFile("art/hero.png", "art/knight.png")).change).toBe(2);
    await renameProjectFile("art/hero.png", "art/knight.png", { dry: true });
    await renameProjectFile("art/hero.png", "art/knight.png", { force: true });
    expect((await undoProjectChange(2)).wrote).toEqual(["demo.toml"]);
    await undoProjectChange();
    await redoProjectChange();
    expect(sent).toEqual([
      { method: "engineProjectRefs", args: ["art/hero.png"] },
      { method: "engineProjectRemove", args: ["old.png"] },
      { method: "engineProjectRename", args: ["art/hero.png", "art/knight.png", false, false] },
      { method: "engineProjectRename", args: ["art/hero.png", "art/knight.png", true, false] },
      { method: "engineProjectRename", args: ["art/hero.png", "art/knight.png", false, true] },
      { method: "engineProjectUndo", args: [2] },
      { method: "engineProjectUndo", args: [null] },
      { method: "engineProjectRedo", args: [null] },
    ]);
  });

  it("hand on the engine's refusal in its words, and know an engine from before a command", async () => {
    const older = new Error('E0412: there is no command or method named "project.rename".');
    answer = () => older;
    await expect(renameProjectFile("a.luau", "b.luau")).rejects.toBe(older);
    expect(engineLacks(older)).toBe(true);
    expect(engineLacks({ kind: "protocol", message: "E0412: no command has that name" })).toBe(true);
    expect(engineLacks(new Error("E0446: something else names it"))).toBe(false);
    expect(engineLacks("the game is not running")).toBe(false);
  });
});
