/**
 * The code Fusion made of a game's C#, method by method, as the engine's inspector says it
 * (`frost fusion inspect --functions --json`): each method's WebAssembly as text, the machine code
 * an export makes of it on this computer, its bytes, and for a method the C compiler took into its
 * callers, those callers. The engine names a method `class_member` in lower case (`lines_step`,
 * `fill_.cctor`) and, from r538, the first and last lines of the script it wrote it from, which
 * the panel marks; for an engine that says no lines, the editor finds that member in the script's
 * text. The engine says no line of each instruction, so a method is matched to its source as a whole.
 */
import type { EngineFusionCode, EngineFusionFunction, EngineFusionLoop } from "@/platform/ipc";
import { codeOnly } from "./fusion";

/** Lines of a script, from 0, both ends in. */
export interface Lines {
  from: number;
  to: number;
}

/** A member of a class in a script's text, as the engine names it, and its lines. */
export interface Member {
  /** `class_member` in lower case, as the engine names a method: `.ctor` and `.cctor` for constructors. */
  key: string;
  lines: Lines[];
}

const TYPE = /\b(?:class|struct|record|interface|enum)\s+(\w+)/;
const SPACE = /\bnamespace\b/;

/**
 * The members of the classes of a script's text that have a body, each with its lines from its
 * declaration to its closing brace; and each class's `.cctor`: its static constructor and the
 * lines of its static fields that are given a value.
 */
export function membersOf(text: string): Member[] {
  const code = codeOnly(text);
  const lineAt = (offset: number) => {
    let line = 0;
    for (let i = code.indexOf("\n"); i >= 0 && i < offset; i = code.indexOf("\n", i + 1)) line++;
    return line;
  };
  interface Open {
    kind: "type" | "space" | "member" | "inner";
    name: string;
    head: number;
    key: string | null;
  }
  const stack: Open[] = [];
  const out = new Map<string, Lines[]>();
  const add = (key: string, lines: Lines) => out.set(key, [...(out.get(key) ?? []), lines]);
  let from = 0;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === ";") {
      // A static field given a value is the class's static constructor's.
      const owner = stack.at(-1);
      const said = code.slice(from, i);
      if (owner?.kind === "type" && /\bstatic\b/.test(said) && /=/.test(said) && !/\(/.test(said.split("=")[0]!)) {
        const at = from + said.search(/\S/);
        add(`${owner.name}_.cctor`, { from: lineAt(at), to: lineAt(i) });
      }
      from = i + 1;
    } else if (c === "{") {
      const head = code.slice(from, i);
      const start = from + Math.max(0, head.search(/\S/));
      const owner = stack.at(-1);
      const type = TYPE.exec(head);
      let open: Open;
      if (type) open = { kind: "type", name: type[1]!.toLowerCase(), head: start, key: null };
      else if (SPACE.test(head)) open = { kind: "space", name: "", head: start, key: null };
      else if (owner?.kind === "type" && /=/.test(head)) {
        // A field given its value in braces: a static one is the static constructor's.
        const key = /\bstatic\b/.test(head) ? `${owner.name}_.cctor` : null;
        open = { kind: "member", name: "", head: start, key };
      } else if (owner?.kind === "type") {
        // A method, or a constructor: the name before its brackets. A property has none.
        const name = /(\w+)\s*(?:<[^<>()]*>)?\s*\(/.exec(head)?.[1] ?? null;
        const ctor = name !== null && name.toLowerCase() === owner.name;
        const key =
          name === null
            ? null
            : `${owner.name}_${ctor ? (/\bstatic\b/.test(head) ? ".cctor" : ".ctor") : name.toLowerCase()}`;
        open = { kind: "member", name: name ?? "", head: start, key };
      } else open = { kind: "inner", name: "", head: start, key: null };
      stack.push(open);
      from = i + 1;
    } else if (c === "}") {
      const closed = stack.pop();
      if (closed?.kind === "member" && closed.key) add(closed.key, { from: lineAt(closed.head), to: lineAt(i) });
      from = i + 1;
    }
  }
  return [...out].map(([key, lines]) => ({ key, lines }));
}

/**
 * The lines of `fn` in its script's text: the first and last the engine says it wrote it from
 * (r538 on: the method's statements), else, from an engine that says none, its member's from
 * its declaration to its closing brace (`membersOf`), else none.
 */
export function linesOf(fn: EngineFusionFunction, members: readonly Member[]): Lines[] {
  if (fn.first != null && fn.last != null) return [{ from: fn.first, to: fn.last }];
  return members.find((m) => m.key === fn.method.toLowerCase())?.lines ?? [];
}

/** The function of the member on `line` of the script at `file`, if Fusion compiled it. */
export function functionAt(
  code: EngineFusionCode,
  file: string,
  members: readonly Member[],
  line: number,
): EngineFusionFunction | null {
  // The engine's own lines first: the method it says it wrote that line into.
  const said = code.functions.find(
    (f) => f.file === file && f.first != null && f.last != null && f.first <= line && line <= f.last,
  );
  if (said) return said;
  const member = members.find((m) => m.lines.some((l) => l.from <= line && line <= l.to));
  if (!member) return null;
  return code.functions.find((f) => f.file === file && f.method.toLowerCase() === member.key) ?? null;
}

/** A function that calls another: one of the module's methods, a way into it, or only its index. */
export type Caller =
  | { kind: "method"; fn: EngineFusionFunction }
  | { kind: "export"; name: string; function: number }
  | { kind: "function"; function: number };

export function callersOf(code: EngineFusionCode, fn: EngineFusionFunction): Caller[] {
  return fn.calledBy.map((index) => {
    const method = code.functions.find((f) => f.function === index);
    if (method) return { kind: "method", fn: method };
    const way = code.exports.find((e) => e.function === index);
    return way ? { kind: "export", name: way.name, function: index } : { kind: "function", function: index };
  });
}

/** The loops the inspector says under `fn`: its own, and those of methods folded into it, at their own lines. */
export function loopsOf(code: EngineFusionCode, fn: EngineFusionFunction): EngineFusionLoop[] {
  return code.loops.filter((l) => l.method === fn.method && l.file === fn.file);
}

/** The methods to pick from: the game's scripts in their order, each its functions by index; the engine's library last. */
export function groupsOf(
  code: EngineFusionCode,
  scripts: readonly string[],
): { file: string | null; functions: EngineFusionFunction[] }[] {
  const byIndex = (a: EngineFusionFunction, b: EngineFusionFunction) => a.function - b.function;
  const groups: { file: string | null; functions: EngineFusionFunction[] }[] = scripts
    .map((file) => ({ file, functions: code.functions.filter((f) => f.file === file).sort(byIndex) }))
    .filter((g) => g.functions.length > 0);
  const known = new Set(scripts);
  const others = [...new Set(code.functions.map((f) => f.file).filter((f): f is string => !!f && !known.has(f)))];
  for (const file of others)
    groups.push({ file, functions: code.functions.filter((f) => f.file === file).sort(byIndex) });
  const library = code.functions.filter((f) => !f.file).sort(byIndex);
  if (library.length) groups.push({ file: null, functions: library });
  return groups;
}

/** How a span of lines is said: "lines 9–27", "line 20", from 1. */
export function spanText(lines: readonly Lines[]): string | null {
  if (!lines.length) return null;
  const from = Math.min(...lines.map((l) => l.from)) + 1;
  const to = Math.max(...lines.map((l) => l.to)) + 1;
  return from === to ? `${from}` : `${from}–${to}`;
}

/** The engine's version line, short: "0.5.0 r538 · 3e97c69e8d7b" of "0.5.0 r538 (commit 3e97c69e8d7b, source …) +dotnet". */
export function engineShort(version: string | null | undefined): string | null {
  if (!version) return null;
  const release = /^[^\s(]+(?:\s+r\d+)?/.exec(version.trim())?.[0] ?? version.trim();
  const commit = /commit\s+([0-9a-f]+)/.exec(version)?.[1];
  return commit ? `${release} · ${commit}` : release;
}
