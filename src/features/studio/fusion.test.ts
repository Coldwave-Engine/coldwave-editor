import { describe, expect, it } from "vitest";
import type { EngineFusion, EngineProblem } from "@/platform/ipc";
import {
  askedOf,
  isDescription,
  classState,
  fusionClasses,
  isFusionSpan,
  refusalOf,
  routesOf,
  scriptsOf,
  type GameFusion,
} from "./fusion";

// The engine's own sentences (r488 and the engine's main of 11 Dec), as `game.check` gives them.
const LOCAL =
  "E0309 count.cs line 19: the script did not compile: CW100: a local of type `System.Runtime.Intrinsics.Vector128<float>` is not in Fusion, the part of C# that runs with no .NET under it: `var spread = Vector128.Create(dt);`. Fix that line and save it again.";
const CALL =
  "E0309 count.cs line 20: the script did not compile: CW100: calling `System.Runtime.Intrinsics.Vector128.Dot` (a `[FusionCompile]` class calls only methods of `[FusionCompile]` classes) is not in Fusion, the part of C# that runs with no .NET under it: `Vector128.Dot(spread, spread)`. Fix that line and save it again.";
const DOT =
  "dots.cs:10: E0309: the script did not compile: CW100: `Dot` of a vector of floats (.NET adds the lanes in another order on each processor) is not in Fusion, the part of C# that runs with no .NET under it: `Vector128.Dot(v, v)`. Fix that line and save it again.";
const CAST =
  "E0309 count.cs line 19: the script did not compile: CW100: a float or a `long` turned straight into a `byte` (write `(byte)(int)` of it) is not in Fusion, the part of C# that runs with no .NET under it: `(byte)dt`. Fix that line and save it again.";
const END =
  "E0309 count.cs line 20: the script did not compile: CW100: writing to an element counted from the end (`a[^1]` is read, and written as `a[a.Length - 1]`) is not in Fusion, the part of C# that runs with no .NET under it: `a[^1]`. Fix that line and save it again.";
const MATHS =
  "E0309 m.cs line 4: the script did not compile: CW100: calling `Math.Max` (`Maths.Max` is the engine's own, and the same everywhere) is not in Fusion, the part of C# that runs with no .NET under it: `Math.Max(a, b)`. Fix that line and save it again.";

describe("a line Fusion refuses", () => {
  it("is read into what, why and the code the engine quotes, the names cut to what tells them", () => {
    expect(refusalOf(LOCAL)).toEqual({
      what: "a local of type `Vector128<float>`",
      why: null,
      code: "var spread = Vector128.Create(dt);",
      instead: null,
    });
    expect(refusalOf(CALL)).toEqual({
      what: "calling `Vector128.Dot`",
      why: "a `[FusionCompile]` class calls only methods of `[FusionCompile]` classes",
      code: "Vector128.Dot(spread, spread)",
      instead: null,
    });
    expect(refusalOf(DOT)?.why).toBe(".NET adds the lanes in another order on each processor");
  });

  it("says what to write only when the engine tells the writer to write it", () => {
    expect(refusalOf(CAST)?.instead).toBe("(byte)(int)");
    expect(refusalOf(MATHS)?.instead).toBe("Maths.Max");
    // An illustration on a name of the engine's own is not what to write here.
    expect(refusalOf(END)?.instead).toBeNull();
    expect(refusalOf(END)?.code).toBe("a[^1]");
  });

  it("is no other problem", () => {
    expect(
      refusalOf("E0309 count.cs line 17: the script did not compile: CS0103: The name 'Math' does not exist"),
    ).toBeNull();
  });
});

const SCRIPT = `// a comment: [FusionCompile] class Nope {}
using Coldwave;

[State] public struct Count { public int Gone; }

[FusionCompile]
public static class Counting
{
    static string said = "} [FusionCompile] class Not {";
    public static void Step(float dt, ref Count count)
    {
        if (count.Gone > 0) { count.Gone--; }
    }
}

[State, FusionCompile]
public static class Drift { public static void Step(float dt) { } }

public static class Plain { }
`;

describe("the classes marked [FusionCompile]", () => {
  it("are found with their lines, from the mark to the closing brace, past comments and strings", () => {
    expect(fusionClasses(SCRIPT)).toEqual([
      { name: "Counting", mark: 5, from: 5, to: 13 },
      { name: "Drift", mark: 15, from: 15, to: 16 },
    ]);
  });
});

const problem = (file: string, line: number, message: string): EngineProblem => ({
  file,
  line,
  message,
  code: "E0309",
  error: true,
  entity: null,
});

describe("where a class stands", () => {
  const counting = { name: "Counting", mark: 5, from: 5, to: 13 };
  const module: EngineFusion = {
    scripts: ["/g/count.cs"],
    moduleBytes: 5046,
    loops: [
      { file: "/g/count.cs", line: 11, method: "step", wide: true, byHand: false, why: null },
      { file: "/g/count.cs", line: 30, method: "other", wide: false, byHand: false, why: "a loop inside it" },
    ],
  };

  it("is being checked between a save and the check's answer", () => {
    expect(classState(counting, "/g/count.cs", [], module, true)).toEqual({ kind: "checking" });
  });

  it("is refused at the lines of its own the check refuses", () => {
    const check = [
      problem("/g/count.cs", 11, CALL),
      problem("/g/count.cs", 11, LOCAL),
      problem("/g/count.cs", 40, CAST),
    ];
    expect(classState(counting, "/g/count.cs", check, null, false)).toEqual({ kind: "refused", lines: [11] });
  });

  it("is compiled with the loops of its lines when the inspector has its script", () => {
    expect(classState(counting, "/g/count.cs", [], module, false)).toEqual({
      kind: "compiled",
      loops: [module.loops[0]],
    });
  });

  it("has no loops to say while a line elsewhere is refused, and waits on C# that does not compile", () => {
    expect(classState(counting, "/g/count.cs", [problem("/g/main.cs", 3, CALL)], null, false)).toEqual({
      kind: "clear",
    });
    const broken = problem("/g/count.cs", 8, "E0309 count.cs line 9: the script did not compile: CS1002: ; expected");
    expect(classState(counting, "/g/count.cs", [broken], null, false)).toEqual({ kind: "unknown" });
  });
});

describe("the routes of a script", () => {
  const game = (over: Partial<GameFusion>): GameFusion => ({
    scripts: ["/g/main.cs", "/g/count.cs"],
    marked: ["/g/main.cs", "/g/count.cs"],
    asked: null,
    here: {},
    routes: [],
    described: [],
    ...over,
  });

  it("are .NET here, Fusion's module on the web and Native AOT on export for a game marked whole", () => {
    expect(routesOf("/g/main.cs", game({}), [])).toEqual({
      here: "dotnet",
      web: "fusion",
      export: "ahead",
      refused: null,
      said: null,
    });
  });

  it("are Fusion native on export when the project asks and every script is marked and clean", () => {
    expect(routesOf("/g/main.cs", game({ asked: "native" }), []).export).toBe("fusion");
    expect(routesOf("/g/main.cs", game({ asked: "native", marked: ["/g/main.cs"] }), []).export).toBe("either");
  });

  it("put .NET in the page for a script not marked, or when the project asks for .NET", () => {
    expect(routesOf("/g/main.cs", game({ marked: ["/g/main.cs"] }), []).web).toBe("dotnet");
    expect(routesOf("/g/main.cs", game({ asked: "dotnet" }), []).web).toBe("dotnet");
  });

  it("name the refused line and say how it runs here as game.info says", () => {
    const routes = routesOf("/g/count.cs", game({ here: { "/g/count.cs": "fusion" } }), [
      problem("/g/count.cs", 20, CALL),
    ]);
    expect(routes).toEqual({ here: "fusion", web: "refused", export: "ahead", refused: 20, said: null });
  });

  it("go by the engine's own word on the export when its check says it", () => {
    const route = (way: string, whole: boolean) => ({ file: "/g/main.cs", way, whole, why: null, said: `${way} line` });
    const asked = game({ asked: "native", marked: ["/g/main.cs"] });
    expect(routesOf("/g/main.cs", { ...asked, routes: [route("fusion", true)] }, [])).toMatchObject({
      export: "fusion",
      said: "fusion line",
    });
    expect(routesOf("/g/main.cs", { ...asked, routes: [route("dotnet", false)] }, []).export).toBe("ahead");
  });
});

describe("an exported game's scripts", () => {
  it("are known by the description the export writes in their place", () => {
    expect(isDescription("compiled 0\nwants x\n")).toBe(true);
    expect(isDescription("using Coldwave;\n")).toBe(false);
  });
});

describe("the project file", () => {
  it("says what it asks of Fusion and which scripts are C#", () => {
    const toml =
      'scene = "a.toml"\nscripts = ["setup.luau", "main.cs", "count.cs"]\n\n[csharp]\nweb = "simd"\nfusion = "native"\n\n[window]\nsize = [1, 2]\n';
    expect(askedOf(toml)).toBe("native");
    expect(askedOf('scripts = ["main.cs"]\n[window]\nfusion = "native"\n')).toBeNull();
    expect(scriptsOf(toml)).toEqual(["main.cs", "count.cs"]);
  });
});

describe("the profiler's spans", () => {
  it("are Fusion's when named fusion or fusion.*", () => {
    expect(["fusion", "fusion.saves", "fusion.native", "fusionx", "scripts"].map(isFusionSpan)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
  });
});
