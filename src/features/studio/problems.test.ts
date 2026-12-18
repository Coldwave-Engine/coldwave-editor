import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({
  check: { errors: 0, warnings: 0, problems: [] as unknown[] },
  refuse: null as string | null,
  checks: 0,
  saved: null as ((e: { type: string; path: string }) => void) | null,
  changed: null as ((e: { created: string[]; modified: string[]; removed: string[] }) => void) | null,
}));

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("@/editor/api", () => ({
  // No file is open: a problem is placed on its whole line.
  editorsFor: () => [],
  onEditorEvent: (listener: typeof engine.saved) => {
    engine.saved = listener;
    return () => (engine.saved = null);
  },
}));
// The editor's side passes them on to the Problems window: that half is what is watched here.
vi.mock("@/editor/lsp/diagnostics", async () => {
  const { publishLocalDiagnostics } = await import("@/platform/localDiagnostics");
  return { setFileDiagnostics: publishLocalDiagnostics };
});
vi.mock("@/platform/ipc", () => ({
  commands: {
    engineCheck: () => {
      engine.checks++;
      return engine.refuse ? Promise.reject(new Error(engine.refuse)) : Promise.resolve(engine.check);
    },
  },
  isTauri: () => true,
  onIdeEvent: (_type: string, listener: typeof engine.changed) => {
    engine.changed = listener;
    return () => (engine.changed = null);
  },
  call: <T>(result: Promise<T>) => result,
}));

import { onLocalDiagnostics } from "@/platform/localDiagnostics";
import { checkGame, installGameCheck, placeOnLine, problemsByFile, said } from "./problems";
import { resetStudio, useStudio } from "./store";

const PROJECT = "/games/pong/game.toml";
const script = {
  file: "/games/pong/pong.luau",
  line: 136,
  code: "E0301",
  error: true,
  message: "E0301 pong.luau line 137: the script is not valid Luau",
  entity: null,
};
const published: Record<string, { line: number; severity: string; code: string | null }[]> = {};
let off: () => void;
let remove: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  resetStudio();
  for (const path of Object.keys(published)) delete published[path];
  Object.assign(engine, { check: { errors: 0, warnings: 0, problems: [] }, refuse: null, checks: 0 });
  off = onLocalDiagnostics((path, producer, items) => {
    expect(producer).toBe("frost");
    published[path] = items.map((d) => ({ line: d.range.start.line, severity: d.severity, code: d.code }));
  });
  remove = installGameCheck();
});

afterEach(() => {
  remove();
  off();
  vi.useRealTimers();
});

const ready = () => useStudio.setState({ phase: "ready", project: PROJECT });
const settle = () => vi.advanceTimersByTimeAsync(200);

describe("the engine's check in Problems", () => {
  it("groups problems by file and gives one in no file to the project file", () => {
    const files = problemsByFile(
      [script, { file: null, line: null, code: null, error: false, message: "W0001: nothing draws", entity: null }],
      PROJECT,
    );
    expect([...files.keys()]).toEqual(["/games/pong/pong.luau", PROJECT]);
    expect(files.get(PROJECT)![0]).toMatchObject({
      severity: "warning",
      source: "frost",
      range: { start: { line: 0 } },
    });
    expect(files.get(script.file)![0]).toMatchObject({
      severity: "error",
      code: "E0301",
      message: "the script is not valid Luau",
      range: { start: { line: 136, col: 0 } },
    });
  });

  it("checks when the game is ready and shows what the engine found", async () => {
    engine.check = { errors: 1, warnings: 0, problems: [script] };
    await settle();
    expect(engine.checks).toBe(0);
    ready();
    await settle();
    expect(engine.checks).toBe(1);
    expect(published).toEqual({ [script.file]: [{ line: 136, severity: "error", code: "E0301" }] });
  });

  it("checks again when a file of the project is saved or changes on disk, once for a burst", async () => {
    ready();
    await settle();
    engine.check = { errors: 1, warnings: 0, problems: [script] };
    engine.saved!({ type: "docSaved", path: script.file });
    engine.changed!({ created: [], modified: [script.file], removed: [] });
    await settle();
    expect(engine.checks).toBe(2);
    expect(published[script.file]).toHaveLength(1);
    engine.changed!({ created: [], modified: ["/elsewhere/notes.md"], removed: [] });
    engine.saved!({ type: "docChanged", path: script.file });
    await settle();
    expect(engine.checks).toBe(2);
  });

  it("clears a file once it is fixed, and everything when the game is gone", async () => {
    engine.check = { errors: 2, warnings: 0, problems: [script, { ...script, file: PROJECT, line: 10 }] };
    ready();
    await settle();
    engine.check = { errors: 1, warnings: 0, problems: [{ ...script, file: PROJECT, line: 10 }] };
    engine.changed!({ created: [], modified: [script.file], removed: [] });
    await settle();
    expect(published[script.file]).toEqual([]);
    expect(published[PROJECT]).toHaveLength(1);
    useStudio.setState({ phase: "stopped" });
    expect(published[PROJECT]).toEqual([]);
  });

  it("shows nothing for an engine without the check or a game that is not running", async () => {
    engine.refuse = 'E0412: there is no command or method named "game.check".';
    ready();
    await settle();
    expect(published).toEqual({});
    engine.refuse = null;
    useStudio.setState({ phase: "stopped" });
    await checkGame();
    expect(engine.checks).toBe(1);
  });

  it("checks a game the engine refused to start, and again when its files change", async () => {
    engine.check = { errors: 1, warnings: 0, problems: [script] };
    useStudio.setState({ phase: "starting", project: PROJECT });
    useStudio.setState({ phase: "stopped", problem: "E0301 pong.luau line 137: the script is not valid Luau" });
    await settle();
    expect(engine.checks).toBe(1);
    expect(published[script.file]).toEqual([{ line: 136, severity: "error", code: "E0301" }]);
    engine.check = { errors: 0, warnings: 0, problems: [] };
    engine.saved!({ type: "docSaved", path: script.file });
    await settle();
    expect(published[script.file]).toEqual([]);
    // Started again: the running game answers from here on.
    useStudio.setState({ phase: "starting", problem: null });
    expect(engine.checks).toBe(2);
  });
});

describe("a problem's words", () => {
  it("drop the code, file and line the editor shows beside them", () => {
    expect(said(script)).toBe("the script is not valid Luau");
    expect(said({ ...script, file: null, line: null, code: "W0210", message: "W0210 a picture is not used" })).toBe(
      "a picture is not used",
    );
    expect(said({ ...script, code: null, message: "E0301 is not this problem's code" })).toBe(
      "E0301 is not this problem's code",
    );
  });
});

describe("where on its line a problem is", () => {
  const problem = (message: string) => ({ file: null, line: 3, code: "W0309", error: false, entity: null, message });
  it("is the first name its message writes between quotes or backticks that the line has", () => {
    const w0309 = problem(
      "W0309 demo.luau: line 4: a function writes `facing`, a `local` declared outside the script's functions (line 2).",
    );
    expect(placeOnLine(w0309, "    facing = dx")).toEqual({ from: 4, to: 10 });
    const typo = problem('E0302 demo.luau line 4: no component is named "Playr". Did you mean "Player"?');
    expect(placeOnLine(typo, '  local vy = get(p, "Playr", "vy")')).toEqual({ from: 21, to: 26 });
  });
  it("is the whole line where the line has none of them, or is not open", () => {
    expect(placeOnLine(problem("E0302: attempt to call a nil value"), "shpe(x)")).toBeNull();
    expect(placeOnLine(problem("a function writes `facing`"), undefined)).toBeNull();
  });
});
