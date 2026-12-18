// @vitest-environment node
import { StringStream } from "@codemirror/language";
import { describe, expect, it } from "vitest";
import type { EngineFusionCode, EngineFusionFunction } from "@/platform/ipc";
import { machineToken } from "./fusionListing";
import { callersOf, engineShort, functionAt, groupsOf, linesOf, loopsOf, membersOf, spanText } from "./fusionMethods";

/** The engine's Fusion bench `fill.cs`: a class whose method is folded into another's step. */
const FILL = [
  "// An array filled through a member.",
  "using Coldwave;",
  "[State] public struct Filled { public int Turn; public int Last; }",
  "[FusionCompile]",
  "public class Bag",
  "{",
  "    public int[] Items;",
  "    public int Count;",
  "    public Bag(int room) { Items = new int[room]; Count = room; }",
  "    public void Fill(int value)",
  "    {",
  "        for (int i = 0; i < Count; i++) Items[i] = value;",
  "    }",
  "}",
  "[FusionCompile]",
  "public static class Fill",
  "{",
  "    static readonly Bag bag = new Bag(32768);",
  "    public static void Step(float dt, ref Filled filled, BodyColumns body)",
  "    {",
  "        filled.Turn++;",
  '        for (int round = 0; round < 16; round++) bag.Fill(filled.Turn + round); // "{"',
  "        filled.Last = bag.Items[filled.Turn & 32767];",
  "    }",
  "}",
  "",
].join("\n");

const fn = (method: string, more: Partial<EngineFusionFunction> = {}): EngineFusionFunction => ({
  file: "/g/fill.cs",
  method,
  function: 0,
  first: null,
  last: null,
  bytes: 100,
  wasm: "  (func (;0;))\n",
  machine: null,
  symbol: null,
  inlined: false,
  calledBy: [],
  ...more,
});

/** Cut from r538's answer for the bench: its step, a static constructor, a library method, and a way in. */
const CODE: EngineFusionCode = {
  engine: "0.5.0 r538 (commit 3e97c69e8d7b, source 5c65875d8b078b1e) +csharp +dotnet",
  kind: "code",
  why: null,
  moduleBytes: 45126,
  functions: [
    // r538's lines (from 0): the step's statements, and the static field the constructor sets.
    fn("fill_step", { function: 14, first: 20, last: 22, bytes: 547, calledBy: [54] }),
    fn("fill_.cctor", { function: 15, first: 17, last: 17, bytes: 114, inlined: true, calledBy: [50] }),
    fn("next", { file: null, function: 26, bytes: 110, calledBy: [24, 15, 14] }),
  ],
  exports: [{ name: "frost_step", function: 54, machine: "0000\tret\n" }],
  loops: [
    { file: "/g/fill.cs", line: 11, method: "fill_step", wide: true, byHand: false, why: null },
    { file: "/g/other.cs", line: 3, method: "fill_step", wide: false, byHand: false, why: "no" },
  ],
  arch: "aarch64",
  compiler: "cc -arch arm64",
  machineNone: null,
  moduleMs: 10709,
  machineMs: 1678,
};

describe("a method's place in its script", () => {
  const members = membersOf(FILL);

  it("finds each member with a body by the engine's name of it, from its declaration to its brace", () => {
    const keys = Object.fromEntries(members.map((m) => [m.key, m.lines]));
    expect(keys["bag_.ctor"]).toEqual([{ from: 8, to: 8 }]);
    expect(keys["bag_fill"]).toEqual([{ from: 9, to: 12 }]);
    expect(keys["fill_step"]).toEqual([{ from: 18, to: 23 }]);
    // A static field given a value is the class's static constructor's.
    expect(keys["fill_.cctor"]).toEqual([{ from: 17, to: 17 }]);
    // A struct's fields and a brace in a comment are no member.
    expect(members).toHaveLength(4);
  });

  it("says a method's lines as the engine says them, and from its member only for an engine that says none", () => {
    expect(linesOf(CODE.functions[0]!, members)).toEqual([{ from: 20, to: 22 }]);
    expect(spanText(linesOf(CODE.functions[0]!, members))).toBe("21–23");
    expect(spanText(linesOf(CODE.functions[1]!, members))).toBe("18");
    // An engine before r538 says no lines: the member's, from its declaration to its brace.
    const before = { ...CODE.functions[0]!, first: null, last: null };
    expect(linesOf(before, members)).toEqual([{ from: 18, to: 23 }]);
    // A method of the engine's library has no line of the script.
    expect(linesOf(CODE.functions[2]!, members)).toEqual([]);
  });

  it("picks the method the caret is in, and nothing in a method Fusion took into another", () => {
    expect(functionAt(CODE, "/g/fill.cs", members, 21)?.method).toBe("fill_step");
    expect(functionAt(CODE, "/g/fill.cs", members, 17)?.method).toBe("fill_.cctor");
    expect(functionAt(CODE, "/g/fill.cs", members, 11)).toBeNull();
    expect(functionAt(CODE, "/g/fill.cs", members, 2)).toBeNull();
  });
});

describe("what the panel says of a method", () => {
  it("names each caller: a method, a way in, or only its function's number", () => {
    const callers = callersOf(CODE, CODE.functions[2]!);
    expect(callers.map((c) => c.kind)).toEqual(["function", "method", "method"]);
    expect(callersOf(CODE, CODE.functions[0]!)).toEqual([{ kind: "export", name: "frost_step", function: 54 }]);
  });

  it("says the loops the engine says under a method, of its own script", () => {
    expect(loopsOf(CODE, CODE.functions[0]!).map((l) => l.line)).toEqual([11]);
  });

  it("lists the scripts in the game's order, and the engine's library last", () => {
    const groups = groupsOf(CODE, ["/g/a.cs", "/g/fill.cs"]);
    expect(groups.map((g) => g.file)).toEqual(["/g/fill.cs", null]);
    expect(groups[0]!.functions.map((f) => f.function)).toEqual([14, 15]);
  });

  it("names the engine by its release and commit", () => {
    expect(engineShort(CODE.engine)).toBe("0.5.0 r538 · 3e97c69e8d7b");
    expect(engineShort("0.0.1 r488")).toBe("0.0.1 r488");
    expect(engineShort(null)).toBeNull();
  });
});

describe("a listing of machine code", () => {
  const tokens = (line: string) => {
    const stream = new StringStream(line, 4, 2);
    const place = { at: "start" as "start" | "name" | "rest" };
    const out: [string, string | null][] = [];
    while (!stream.eol()) {
      const style = machineToken(stream, place);
      const text = line.slice(stream.start, stream.pos).trim();
      if (text) out.push([text, style]);
      stream.start = stream.pos;
    }
    return out;
  };

  it("reads otool's address, instruction, registers and numbers", () => {
    expect(tokens("0000000000005bb4\tsub\tsp, sp, #0x60")).toEqual([
      ["0000000000005bb4", "comment"],
      ["sub", "keyword"],
      ["sp", "variableName"],
      [",", "punctuation"],
      ["sp", "variableName"],
      [",", "punctuation"],
      ["#0x60", "number"],
    ]);
    expect(tokens("0000000000005bf4\tb.lt\t0x5d08")).toEqual([
      ["0000000000005bf4", "comment"],
      ["b.lt", "keyword"],
      ["0x5d08", "number"],
    ]);
  });

  it("reads objdump's address and a call's symbol", () => {
    expect(tokens("    1130:\tcall   <w2c_game_f2>")).toEqual([
      ["1130:", "comment"],
      ["call", "keyword"],
      ["<w2c_game_f2>", "labelName"],
    ]);
  });
});
