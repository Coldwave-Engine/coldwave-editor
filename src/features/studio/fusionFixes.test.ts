import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import type { EngineProblem } from "@/platform/ipc";
import { applyChanges, fixChanges, fixOf } from "./checkFixes";
import { words } from "./codeProblems";
import { markOff } from "./fusionLens";
import { placeOnLine } from "./problems";

// The engine's own sentences for lines Fusion refuses (CW100), as `game.check` gives them.
const CAST =
  "E0309 count.cs line 3: the script did not compile: CW100: a float or a `long` turned straight into a `byte` (write `(byte)(int)` of it) is not in Fusion, the part of C# that runs with no .NET under it: `(byte)dt`. Fix that line and save it again.";
const MATHS =
  "E0309 count.cs line 3: the script did not compile: CW100: calling `System.Math.Max` (`Maths.Max` is the engine's own, and the same everywhere) is not in Fusion, the part of C# that runs with no .NET under it: `Math.Max(a, b)`. Fix that line and save it again.";
const CALL =
  "E0309 count.cs line 3: the script did not compile: CW100: calling `System.Runtime.Intrinsics.Vector128.Dot` (a `[FusionCompile]` class calls only methods of `[FusionCompile]` classes) is not in Fusion, the part of C# that runs with no .NET under it: `Vector128.Dot(v, v)`. Fix that line and save it again.";

const problem = (message: string): EngineProblem => ({
  file: "/g/count.cs",
  line: 2,
  message,
  code: "E0309",
  error: true,
  entity: null,
});

describe("Fusion's refusals in the code", () => {
  it("are said as what Fusion does not take, then why, under the analyzer's own code", () => {
    expect(words(problem(CALL))).toEqual({
      first: "Calling Vector128.Dot is not in Fusion.",
      rest: "A [FusionCompile] class calls only methods of [FusionCompile] classes.",
      code: "CW100",
    });
    expect(words(problem(CAST)).instead).toBe("(byte)(int)");
  });

  it("are underlined on the code the engine quotes, as the line writes it", () => {
    const line = "        count.Spread = Vector128.Dot(v, v) * 2;";
    expect(placeOnLine(problem(CALL), line)).toEqual({ from: 23, to: 23 + "Vector128.Dot(v, v)".length });
  });

  it("are fixed where the engine names what to write: the engine's maths", () => {
    const fix = fixOf(problem(MATHS))!;
    expect(fix).toEqual({ kind: "call", title: "Use Maths.Max", was: "Math.Max", now: "Maths.Max" });
    const script = "class C {\n  void S() {\n    int m = Math.Max(a, b);\n  }\n}\n";
    expect(applyChanges(script, fixChanges(fix, 3, { script, project: null }).changes)).toBe(
      script.replace("Math.Max", "Maths.Max"),
    );
  });

  it("are fixed where the engine names what to write: a cast through a whole number, once", () => {
    const fix = fixOf(problem(CAST))!;
    expect(fix).toEqual({
      kind: "write",
      title: "Write (byte)(int)",
      was: "(byte)",
      now: "(byte)(int)",
      within: "(byte)dt",
    });
    const script = "a\nb\n    byte b = (byte)dt;\n";
    const once = applyChanges(script, fixChanges(fix, 3, { script, project: null }).changes);
    expect(once).toBe("a\nb\n    byte b = (byte)(int)dt;\n");
    // Made already: the quoted code is no longer on the line, and nothing more is written.
    expect(fixChanges(fix, 3, { script: once, project: null }).changes).toEqual([]);
  });

  it("are not fixed where the engine names nothing to write", () => {
    expect(fixOf(problem(CALL))).toBeNull();
  });
});

describe("taking the mark off a class", () => {
  const at = (text: string, line: number) => {
    const state = EditorState.create({ doc: text });
    const change = markOff(state, line);
    return change && applyChanges(text, [change]);
  };

  it("takes away its own line, or its name from a list of marks", () => {
    expect(at("[FusionCompile]\npublic static class A { }\n", 0)).toBe("public static class A { }\n");
    expect(at("  [State, FusionCompile]\nclass A { }\n", 0)).toBe("  [State]\nclass A { }\n");
    expect(at("[FusionCompile, Other]\nclass A { }\n", 0)).toBe("[Other]\nclass A { }\n");
    expect(at("// none here\nclass A { }\n", 0)).toBeNull();
  });
});
