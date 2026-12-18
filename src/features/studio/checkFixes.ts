/**
 * The fix a problem of the engine's check names, read from its words, and the edit it makes.
 * The check says what to do in its message ("Did you mean "Player"?", "Move it into `state`",
 * "add "jmp.wav" there", "as `sped = 1`"); a fix is offered only where the message names one,
 * and does that and no more. The engine gives no fix as data (`game.check` answers
 * {severity, code, file, line, message}), so its sentences are read here.
 */
import { tx } from "@/platform/i18n";
import type { EngineProblem } from "@/platform/ipc";
import { localUses } from "./luauNames";
import { placeAt } from "./luauAssist";
import { firstNotAfter } from "./notAfter";

export type CheckFix =
  /** On the problem's line, the name between quotes `was` is written `now`. */
  | { kind: "rename"; title: string; was: string; now: string }
  /** On the problem's line of a C# script, the call `was` (with or without `System.`) is the engine's `now`. */
  | { kind: "call"; title: string; was: string; now: string }
  /** On the problem's line, inside the code the check quotes (`within`), `was` is written `now`. */
  | { kind: "write"; title: string; was: string; now: string; within: string }
  /** A `local` a function writes, declared at `line`, is kept in `state` instead. */
  | { kind: "toState"; title: string; name: string; line: number }
  /** The project file lists the sound under `sounds`. */
  | { kind: "listSound"; title: string; sound: string }
  /** The project file's `[tuning]` gets the number. */
  | { kind: "addTuning"; title: string; name: string; value: string };

/** A replacement in one file's text: offsets of the text as it is. */
export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

/** The fewest single-letter edits from `a` to `b`. */
function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = row[j]!;
      row[j] = Math.min(up + 1, row[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return row[b.length]!;
}

/** The fix the problem's message names, when it names one. */
export function fixOf(problem: Pick<EngineProblem, "message" | "file">): CheckFix | null {
  const m = problem.message;
  // "no component is named "Playr". Did you mean "Player"?"
  const mean = /"([^"\n]+)"[^"\n]*?\.\s*Did you mean "([^"\n]+)"\?/.exec(m);
  if (mean) return { kind: "rename", title: tx`Write ${mean[2]!}`, was: mean[1]!, now: mean[2]! };
  // "component "Rect" has no field "width". Its fields: w, h, color, layer."
  const field = /has no field "([^"\n]+)"\. Its fields: ([\w, ]+)\./.exec(m);
  if (field) {
    const was = field[1]!;
    const near = field[2]!
      .split(/,\s*/)
      .map((name) => ({ name, far: distance(was.toLowerCase(), name.toLowerCase()) }))
      .sort((a, b) => a.far - b.far)[0];
    // One of the fields the check lists, when it is that name misspelt or cut short.
    if (near && (near.far <= 2 || was.startsWith(near.name) || near.name.startsWith(was)))
      return { kind: "rename", title: tx`Write ${near.name}`, was, now: near.name };
    return null;
  }
  // C#: "CW104: `Math.Sin` gives different answers on different machines (...); `Maths.Sin` is the engine's own"
  const own = /CW10\d: `([\w.]+)`[^`]*`([\w.]+)` is the engine's own/.exec(m);
  if (own) return { kind: "call", title: tx`Use ${own[2]!}`, was: own[1]!, now: own[2]! };
  // Fusion: "CW100: calling `System.Math.Max` (`Maths.Max` is the engine's own, ...) is not in Fusion"
  const maths = /CW100: calling `(?:System\.)?((?:Math|MathF)\.\w+)` \(`(Maths\.\w+)` is the engine's own/.exec(m);
  if (maths) return { kind: "call", title: tx`Use ${maths[2]!}`, was: maths[1]!, now: maths[2]! };
  // Fusion: "a float or a `long` turned straight into a `byte` (write `(byte)(int)` of it) ...: `(byte)speed`"
  const cast = /CW100: .*?turned straight into a `(\w+)` \(write `(\(\w+\)\(\w+\))` of it\).*: `([^`]+)`/s.exec(m);
  if (cast) {
    const written = cast[2]!;
    return { kind: "write", title: tx`Write ${written}`, was: `(${cast[1]!})`, now: written, within: cast[3]! };
  }
  const outside =
    /writes `(\w+)`, a `local` declared outside the script's functions \(line (\d+)\)[^]*Move it into `state`/.exec(m);
  if (outside && problem.file?.endsWith(".luau"))
    return { kind: "toState", title: tx("Move it into state"), name: outside[1]!, line: Number(outside[2]) };
  const sound = /asked for the sound "([^"\n]+)", which was not loaded[^]*add "[^"\n]+" there/.exec(m);
  if (sound) return { kind: "listSound", title: tx`List ${sound[1]!} under sounds`, sound: sound[1]! };
  const tuning = /no tuning value named "(\w+)"[^]*as `\w+ = ([-\d.]+)`/.exec(m);
  if (tuning) return { kind: "addTuning", title: tx`Add ${tuning[1]!} to tuning`, name: tuning[1]!, value: tuning[2]! };
  return null;
}

/** The start of each line (from 1) of `text`. */
function lineStart(text: string, line: number): number | null {
  let at = 0;
  for (let n = 1; n < line; n++) {
    const next = text.indexOf("\n", at);
    if (next < 0) return null;
    at = next + 1;
  }
  return at;
}

function lineOf(text: string, line: number): { from: number; text: string } | null {
  const from = lineStart(text, line);
  if (from === null) return null;
  const end = text.indexOf("\n", from);
  return { from, text: text.slice(from, end < 0 ? undefined : end) };
}

/** The name written on line `line` of a script, put right. */
function renameOnLine(text: string, line: number, was: string, now: string): TextChange[] {
  const at = lineOf(text, line);
  if (!at) return [];
  for (const quote of ['"', "'"]) {
    const i = at.text.indexOf(`${quote}${was}${quote}`);
    if (i >= 0) return [{ from: at.from + i + 1, to: at.from + i + 1 + was.length, insert: now }];
  }
  return [];
}

/** The call written on line `line` of a C# script, as the engine's own. */
function callOnLine(text: string, line: number, was: string, now: string): TextChange[] {
  const at = lineOf(text, line);
  const call = firstNotAfter(at?.text ?? "", new RegExp(`(?:System\\.)?${was.replace(/\./g, "\\.")}(?!\\w)`), /[\w.]/);
  return at && call ? [{ from: at.from + call.index, to: at.from + call.index + call[0].length, insert: now }] : [];
}

/** Inside the code `within` on line `line`, the first `was` that is not already `now` is written `now`. */
function writeOnLine(text: string, line: number, was: string, now: string, within: string): TextChange[] {
  const at = lineOf(text, line);
  const code = at ? at.text.indexOf(within) : -1;
  if (!at || code < 0) return [];
  const i = within.indexOf(was);
  if (i < 0 || within.startsWith(now, i)) return [];
  const from = at.from + code + i;
  return [{ from, to: from + was.length, insert: now }];
}

/**
 * The local kept in `state`: its declaration, `local facing = 1`, becomes a line that gives
 * `state.facing` that value only when it has none (a reload keeps `state`, as it kept the
 * local's value through steps), and every use of the local in the script is `state.facing`.
 * A declaration of several names, or of none on that line, is left: no fix is made.
 */
function intoState(text: string, name: string, line: number): TextChange[] {
  const at = lineOf(text, line);
  const decl = at && new RegExp(`^(\\s*)local\\s+${name}\\s*(?:=\\s*(.*?))?\\s*(--.*)?$`).exec(at.text);
  if (!at || !decl) return [];
  const declared = at.from + at.text.indexOf(name, decl[1]!.length + 5);
  if (placeAt(text, Math.min(text.length, declared + name.length + 1)).names.get(name)?.at !== declared) return [];
  const [, indent, value, comment] = decl;
  const kept = value
    ? `${indent}if state.${name} == nil then state.${name} = ${value} end${comment ? ` ${comment}` : ""}`
    : `${indent}${comment ?? ""}`;
  const changes: TextChange[] = [{ from: at.from, to: at.from + at.text.length, insert: kept }];
  for (const use of localUses(text, name, declared))
    if (use.from !== declared) changes.push({ from: use.from, to: use.to, insert: `state.${name}` });
  return changes;
}

/** `sounds = ["a.wav"]` with one more, or the list made under the project's other lists. */
function listSound(text: string, sound: string): TextChange[] {
  const list = /^sounds\s*=\s*\[([^\]\n]*)\]/m.exec(text);
  if (list) {
    const close = list.index + list[0].length - 1;
    const empty = list[1]!.trim() === "";
    return [{ from: close, to: close, insert: `${empty ? "" : ", "}"${sound}"` }];
  }
  const after = [...text.matchAll(/^(?:scripts|scenes|scene)\s*=.*$/gm)].at(-1);
  const at = after ? after.index + after[0].length : 0;
  return [{ from: at, to: at, insert: `${after ? "\n" : ""}sounds = ["${sound}"]${after ? "" : "\n"}` }];
}

/** `[tuning]` with one more number, after the last it has; the table made at the end when there is none. */
function addTuning(text: string, name: string, value: string): TextChange[] {
  const head = /^\[tuning\][ \t]*$/m.exec(text);
  if (!head) {
    const gap = text.endsWith("\n") ? "\n" : "\n\n";
    return [{ from: text.length, to: text.length, insert: `${gap}[tuning]\n${name} = ${value}\n` }];
  }
  let end = head.index + head[0].length;
  const rest = text.slice(end);
  const next = /^\s*\[/m.exec(rest);
  const body = next ? rest.slice(0, next.index) : rest;
  const last = [...body.matchAll(/^[ \t]*[\w"]+\s*=.*$/gm)].at(-1);
  if (last) end += last.index + last[0].length;
  return [{ from: end, to: end, insert: `\n${name} = ${value}` }];
}

/**
 * The edit a fix makes: of the script the problem is in (`script`, its text), or of the project
 * file (`project`, its text). Empty when the text is no longer as the problem found it.
 */
export function fixChanges(
  fix: CheckFix,
  problemLine: number | null,
  texts: { script: string | null; project: string | null },
): { file: "script" | "project"; changes: TextChange[] } {
  switch (fix.kind) {
    case "rename":
      return {
        file: "script",
        changes: texts.script && problemLine ? renameOnLine(texts.script, problemLine, fix.was, fix.now) : [],
      };
    case "call":
      return {
        file: "script",
        changes: texts.script && problemLine ? callOnLine(texts.script, problemLine, fix.was, fix.now) : [],
      };
    case "write":
      return {
        file: "script",
        changes:
          texts.script && problemLine ? writeOnLine(texts.script, problemLine, fix.was, fix.now, fix.within) : [],
      };
    case "toState":
      return { file: "script", changes: texts.script ? intoState(texts.script, fix.name, fix.line) : [] };
    case "listSound":
      return { file: "project", changes: texts.project !== null ? listSound(texts.project, fix.sound) : [] };
    case "addTuning":
      return { file: "project", changes: texts.project !== null ? addTuning(texts.project, fix.name, fix.value) : [] };
  }
}

/** Applies changes to a text, for tests and for a file that is not open. */
export function applyChanges(text: string, changes: readonly TextChange[]): string {
  return [...changes]
    .sort((a, b) => b.from - a.from)
    .reduce((out, c) => out.slice(0, c.from) + c.insert + out.slice(c.to), text);
}
