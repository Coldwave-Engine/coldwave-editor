import { describe, expect, it } from "vitest";
import { makeBreakpoint } from "@/features/debugger/breakpoints/model";
import { stopLines } from "./breakpoints";
import { cornerAt, errorStatus, marked, pauseTask, place, rows, short, stopPlace, type Pause } from "./pause";
import { KEPT_LINES, saidText, unseenMore, withMore } from "./said";

const of = (name: string, kind: string, value: string, reference: number | null = null, thing?: [string, string]) => ({
  name,
  kind,
  value,
  reference,
  entity: thing?.[0] ?? null,
  entityName: thing?.[1] ?? null,
});

describe("a stopped script", () => {
  it("is named by its file and line", () => {
    expect(place({ name: "step", file: "/game/main.luau", script: "main.luau", line: 42 })).toBe("main.luau:42");
  });

  it("shows a function's own values first, then the script's, without the functions around it", () => {
    const shown = rows({
      locals: [of("dt", "number", "0.016"), of("who", "string", "ada")],
      upvalues: [of("kit", "table", "table", 1), of("play", "function", "function"), of("FALL", "number", "1500")],
    });
    expect(shown.map((v) => `${v.name}=${v.value}`)).toEqual(["dt=0.016", 'who="ada"', "kit=table", "FALL=1500"]);
    expect(shown[2]).toMatchObject({ ref: 1, entries: null });
  });

  it("says a thing by its name, and a number at four places at most", () => {
    const shown = rows({
      locals: [of("slime", "number", "3", null, ["e3.0", "slime_1"]), of("dt", "number", "0.016666666666666666")],
      upvalues: [of("x", "number", "29.8")],
    });
    expect(shown.map((v) => `${v.name}=${v.value}`)).toEqual(["slime=slime_1", "dt=0.0167", "x=29.8"]);
  });

  it("marks the values that are not what they were at the stop before", () => {
    const before = rows({ locals: [of("x", "number", "1"), of("y", "number", "2")], upvalues: [] });
    const now = rows({
      locals: [of("x", "number", "1"), of("y", "number", "3"), of("z", "number", "9")],
      upvalues: [],
    });
    expect(marked(now, before).map((v) => v.changed)).toEqual([false, true, false]);
  });

  it("stands in the corner it is let go nearest", () => {
    const around = { left: 100, top: 50, width: 800, height: 600 };
    expect(cornerAt(around, { left: 120, top: 60, width: 392, height: 200 })).toBe("top-start");
    expect(cornerAt(around, { left: 480, top: 400, width: 392, height: 200 })).toBe("bottom-end");
  });
});

describe("the breakpoints the game is sent", () => {
  const at = (line: number, props = {}) => makeBreakpoint(line, props);

  it("are the lines that stop it, counted from 1, in the game's own scripts", () => {
    const lines = stopLines(
      {
        "/game/main.luau": [at(0), at(41), at(7, { enabled: false }), at(9, { logMessage: "seen" })],
        "/game/lib/kit.luau": [],
        "/game/notes.md": [at(3)],
        "/other/main.luau": [at(3)],
      },
      false,
      "/game",
    );
    expect([...lines]).toEqual([
      ["/game/main.luau", [1, 42]],
      ["/game/lib/kit.luau", []],
    ]);
  });

  it("are none while breakpoints are muted", () => {
    expect([...stopLines({ "/game/main.luau": [at(4)] }, true, "/game")]).toEqual([["/game/main.luau", []]]);
  });
});

describe("a number among the values", () => {
  it("is shown at four places and six digits that count at most, and kept whole", () => {
    expect(short("0.01666666753590107")).toBe("0.0167");
    expect(short("1500")).toBe("1500");
    expect(short("123456789")).toBe("123457000");
    expect(short("-0.5")).toBe("-0.5");
    const [dt] = rows({ locals: [of("dt", "number", "0.01666666753590107")], upvalues: [] });
    expect([dt?.value, dt?.full]).toEqual(["0.0167", "0.01666666753590107"]);
  });
});

describe("a stop put into words", () => {
  const frame = (name: string, line: number) => ({ name, file: "/game/main.luau", script: "main.luau", line });
  const pause: Pause = {
    reason: "error",
    error: "E0302: attempt to index nil with 'x'",
    code: "E0302",
    frames: [frame("world", 385), frame("step", 570)],
    frame: 0,
    values: rows({ locals: [of("hero", "nil", "nil")], upvalues: [] }),
    waiting: [],
    step: 257,
    entity: null,
  };

  it("is the status while a script is held on its error, and only then", () => {
    expect(errorStatus(pause)).toBe("E0302 main.luau:385");
    expect(errorStatus({ ...pause, reason: "breakpoint", error: null, code: null })).toBeNull();
    expect(errorStatus(null)).toBeNull();
  });

  it("tells an agent where, why, in which functions and with what values", () => {
    expect(pauseTask(pause).split("\n")).toEqual([
      "A script of the game stopped on an error.",
      "Where: main.luau, line 385",
      "Engine message: E0302: attempt to index nil with 'x'",
      "Functions, the innermost first:",
      "  world (main.luau:385)",
      "  step (main.luau:570)",
      "Values in world:",
      "  hero = nil",
    ]);
  });
});

describe("what the game said", () => {
  const line = (number: number, text = "hello\t3") => ({
    number,
    step: number,
    warning: false,
    file: "/game/main.luau",
    name: "main.luau",
    line: 543,
    text,
  });

  it("is written with the place of the print", () => {
    expect(saidText(line(1))).toBe("main.luau:543 hello 3");
    expect(saidText({ ...line(1), warning: true, file: null, name: null, line: null, text: "W0438" })).toBe("W0438");
  });

  it("keeps the latest lines and counts those not yet looked at beside the one shown", () => {
    const many = Array.from({ length: KEPT_LINES + 5 }, (_, i) => line(i + 1));
    const kept = withMore(many.slice(0, 3), many.slice(3));
    expect([kept.length, kept[0]?.number, kept.at(-1)?.number]).toEqual([KEPT_LINES, 6, KEPT_LINES + 5]);
    expect(unseenMore({ lines: many.slice(0, 13), seen: 0 })).toBe(12);
    expect(unseenMore({ lines: many.slice(0, 13), seen: 13 })).toBe(0);
  });
});

describe("the stop's place in the dock line", () => {
  it("is line:column when the engine says the column, and left to words when it does not", () => {
    expect(stopPlace({ line: 18, column: 9 })).toBe("18:9");
    expect(stopPlace({ line: 18 })).toBeNull();
    expect(stopPlace({ line: 18, column: null })).toBeNull();
  });
});
