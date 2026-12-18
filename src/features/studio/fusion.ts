/**
 * Fusion, the engine's own C# compiler, as the editor reads it: what the engine says and nothing
 * worked out beyond it. A class marked `[FusionCompile]` is held to Fusion as the script is
 * compiled, and each line outside it is a CW100 of the engine's check (`game.check`), at its line,
 * with the reason in the engine's words; a game with none has Fusion's module, whose loops the
 * engine's inspector says (`frost fusion inspect`). Which way each script runs where is the export's
 * own rule (`export/csharp.rs` of the engine): .NET while you work; on the web Fusion's module when
 * every script is marked, else .NET's runtime in the page; on export .NET's Native AOT unless the
 * project asks `[csharp] fusion = "native"`.
 */
import type { EngineFusion, EngineFusionLoop, EngineFusionRoute, EngineProblem } from "@/platform/ipc";

/** What the engine says of a line Fusion refuses. */
export interface Refusal {
  /** What is refused, in the engine's words, its names cut to the last that tell it ("calling `Math.Max`"). */
  what: string;
  /** Why, when the engine says it in brackets. */
  why: string | null;
  /** The code the engine quotes from the line. */
  code: string | null;
  /** What to write instead, when the engine names it. */
  instead: string | null;
}

const CODE = "CW100: ";
const NOT_IN = " is not in Fusion, the part of C# that runs with no .NET under it";
/** Namespaces a name is said without: the type and its member tell what it is. */
const SPACES = /`(?:(?:System|Runtime|Intrinsics|Numerics|Collections|Generic|Text|Linq|Coldwave)\.)+/g;

/** The engine's sentence of a line Fusion refuses, read: `null` for any other problem. */
export function refusalOf(message: string): Refusal | null {
  const at = message.indexOf(CODE);
  if (at < 0) return null;
  const body = message
    .slice(at + CODE.length)
    .replace(/\s*Fix that line and save it again\.?\s*$/, "")
    .trim();
  const cut = body.indexOf(NOT_IN);
  let head = (cut < 0 ? body : body.slice(0, cut)).replace(/:\s*it$/, "").trim();
  const tail = cut < 0 ? "" : body.slice(cut + NOT_IN.length);
  const code = /^:\s*`(.*)`\.?$/s.exec(tail)?.[1] ?? null;
  let why: string | null = null;
  if (head.endsWith(")")) {
    let depth = 0;
    for (let i = head.length - 1; i >= 0; i--) {
      if (head[i] === ")") depth++;
      else if (head[i] === "(" && --depth === 0) {
        why = head.slice(i + 1, -1).trim();
        head = head.slice(0, i).trim();
        break;
      }
    }
  }
  return { what: head.replace(SPACES, "`"), why: why?.replace(SPACES, "`") ?? null, code, instead: insteadOf(why) };
}

/** What the engine's reason names to write instead: "(write `(byte)(int)` of it)", "`Maths.Max` is the engine's own". */
function insteadOf(why: string | null): string | null {
  if (!why) return null;
  // Only what the engine tells the writer to write: "written as `a[a.Length - 1]`" shows the way on a name of its own.
  const write = /(?:^|[\s:])write `([^`]+)`/.exec(why);
  if (write) return write[1]!;
  return /`(Maths\.\w+)` is the engine's own/.exec(why)?.[1] ?? null;
}

/** Whether a problem of the check is a line Fusion refuses. */
export function isRefusal(problem: Pick<EngineProblem, "message">): boolean {
  return problem.message.includes(CODE);
}

/** A class marked `[FusionCompile]` in a script's text. Lines from 0. */
export interface FusionClass {
  name: string;
  /** The line of its mark. */
  mark: number;
  /** Its first and last lines: the mark's to its closing brace's. */
  from: number;
  to: number;
}

/** The text with its comments, strings and characters blanked, every offset kept. */
export function codeOnly(text: string): string {
  let out = "";
  let i = 0;
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  while (i < text.length) {
    const rest = text.slice(i, i + 3);
    let end = -1;
    if (rest.startsWith("//")) end = text.indexOf("\n", i) < 0 ? text.length : text.indexOf("\n", i);
    else if (rest.startsWith("/*")) end = text.indexOf("*/", i + 2) < 0 ? text.length : text.indexOf("*/", i + 2) + 2;
    else if (rest.startsWith('"""'))
      end = text.indexOf('"""', i + 3) < 0 ? text.length : text.indexOf('"""', i + 3) + 3;
    else if (/^(?:\$@|@\$|@)"/.test(rest) || /^\$?"/.test(rest) || rest[0] === "'") {
      const quote = rest[0] === "'" ? "'" : '"';
      const verbatim = /^(?:\$@|@\$|@)"/.test(rest);
      let j = text.indexOf(quote, i) + 1;
      while (j < text.length) {
        if (!verbatim && text[j] === "\\") j += 2;
        else if (text[j] === quote && verbatim && text[j + 1] === quote) j += 2;
        else if (text[j] === quote || (!verbatim && text[j] === "\n")) break;
        else j++;
      }
      end = Math.min(text.length, j + 1);
    }
    if (end > i) {
      out += blank(text.slice(i, end));
      i = end;
    } else out += text[i++];
  }
  return out;
}

/** Each class of a script marked `[FusionCompile]`, in its order: the mark may share a list (`[State, FusionCompile]`). */
export function fusionClasses(text: string): FusionClass[] {
  const code = codeOnly(text);
  const lineAt = (offset: number) => code.slice(0, offset).split("\n").length - 1;
  const out: FusionClass[] = [];
  const marks = /\[[^\]]*\b(?:Coldwave\.)?FusionCompile(?:Attribute)?\b[^\]]*\]/g;
  for (const mark of code.matchAll(marks)) {
    const after = code.slice(mark.index + mark[0].length);
    const head = /^(?:\s*\[[^\]]*\])*[\w\s]*?\b(?:class|struct|record)\s+(\w+)[^{;]*\{/.exec(after);
    if (!head) continue;
    let at = mark.index + mark[0].length + head[0].length;
    for (let depth = 1; at < code.length && depth > 0; at++) {
      if (code[at] === "{") depth++;
      else if (code[at] === "}") depth--;
    }
    out.push({ name: head[1]!, mark: lineAt(mark.index), from: lineAt(mark.index), to: lineAt(at - 1) });
  }
  return out;
}

/** Where a marked class stands, as the last check and inspector said. */
export type ClassState =
  | { kind: "checking" }
  | { kind: "refused"; lines: number[] }
  | { kind: "compiled"; loops: EngineFusionLoop[] }
  /** Nothing in it is refused, and there is no module to say its loops: a line elsewhere is refused. */
  | { kind: "clear" }
  /** The script's C# does not compile at all: Fusion has nothing to say until it does. */
  | { kind: "unknown" };

/** The state of class `of` in the script at `path`: its refused lines from the check, else its loops from the inspector. */
export function classState(
  of: FusionClass,
  path: string,
  check: readonly EngineProblem[],
  fusion: EngineFusion | null,
  checking: boolean,
): ClassState {
  if (checking) return { kind: "checking" };
  const inside = (line: number | null) => line !== null && line >= of.from && line <= of.to;
  const mine = check.filter((p) => p.file === path && inside(p.line));
  const refused = mine.filter(isRefusal);
  if (refused.length)
    return { kind: "refused", lines: [...new Set(refused.map((p) => p.line!))].sort((a, b) => a - b) };
  if (mine.some((p) => p.error)) return { kind: "unknown" };
  if (!fusion?.scripts.includes(path)) return { kind: "clear" };
  return { kind: "compiled", loops: fusion.loops.filter((l) => l.file === path && inside(l.line)) };
}

/** What runs a C# script where, as the engine's export decides. */
export interface Routes {
  /** While you work in the editor: `game.info`'s word, else .NET. */
  here: "dotnet" | "ahead" | "fusion";
  /** In a web page: Fusion's module, .NET's runtime, or none yet (a marked line is refused: the export stops). */
  web: "fusion" | "dotnet" | "refused";
  /** On a desktop or a phone. "either": Fusion's when it compiles all of the script, which the export says. */
  export: "fusion" | "ahead" | "either";
  /** The first refused line of the script, from 0, when it has one. */
  refused: number | null;
  /** The engine's own line for the export's way, when it says one. */
  said: string | null;
}

export interface GameFusion {
  /** The game's C# scripts, absolute. */
  scripts: string[];
  /** The scripts with a class marked `[FusionCompile]`. */
  marked: string[];
  /** `[csharp] fusion` of the project: "native", "dotnet" or none. */
  asked: string | null;
  /** `game.info`'s `csharp.scripts` by absolute path: each script's word for how it runs here. */
  here: Record<string, string>;
  /** Which way an export takes each script, as the engine's check says (none from r488 and before). */
  routes: EngineFusionRoute[];
  /** The scripts of an exported game that Fusion compiled: the export wrote a description in their place. */
  described: string[];
}

/** Whether a script's text is what an export writes in place of a C# script Fusion compiled. */
export function isDescription(text: string): boolean {
  return /^compiled \d+\n/.test(text);
}

/** The routes of the script at `path` in `game`, given the check's problems. */
export function routesOf(path: string, game: GameFusion, check: readonly EngineProblem[]): Routes {
  const refusals = check.filter(isRefusal);
  const mine = refusals.filter((p) => p.file === path).map((p) => p.line ?? 0);
  const word = game.here[path];
  const here = word === "fusion" ? "fusion" : word === "ahead" ? "ahead" : "dotnet";
  const everyMarked = game.scripts.length > 0 && game.scripts.every((s) => game.marked.includes(s));
  const web = game.asked === "dotnet" || !everyMarked ? "dotnet" : refusals.length ? "refused" : "fusion";
  const marked = game.marked.includes(path);
  // The engine's word on the export when it gives one; else the export's rule, which cannot know
  // without it whether Fusion compiles all of a script the project asks Fusion for.
  const route = game.routes.find((r) => r.file === path);
  const exported = route
    ? route.way === "fusion"
      ? "fusion"
      : "ahead"
    : game.asked !== "native"
      ? "ahead"
      : marked && everyMarked && !refusals.length
        ? "fusion"
        : "either";
  return { here, web, export: exported, refused: mine.length ? Math.min(...mine) : null, said: route?.said ?? null };
}

/** `[csharp] fusion` of a project file's text: what it asks, or null. */
export function askedOf(project: string): string | null {
  const table = /^\[csharp\][ \t]*$([^]*?)(?=^\[|(?![^]))/m.exec(project);
  return table ? (/^\s*fusion\s*=\s*"(\w+)"/m.exec(table[1]!)?.[1] ?? null) : null;
}

/** The C# scripts a project file's text lists under `scripts`, as written. */
export function scriptsOf(project: string): string[] {
  const list = /^scripts\s*=\s*\[([^\]]*)\]/m.exec(project);
  return list ? [...list[1]!.matchAll(/"([^"]+\.cs)"/g)].map((m) => m[1]!) : [];
}

/** Fusion's own spans in the profiler: `fusion` and every `fusion.*`. */
export function isFusionSpan(name: string): boolean {
  return name === "fusion" || name.startsWith("fusion.");
}
