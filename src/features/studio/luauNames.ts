/**
 * Which of the game's names a place of a script is on, read from the text as the editor's
 * reading of the reference reads it (`luauAssist`): a part or a field named to the engine, a
 * thing, an event, an input action, a tuning number, a file of the game, a member of one of its
 * libraries, or a name the script declares. What the engine is then asked about it (where it
 * is declared, every place that names it) is `luauGo`'s.
 */
import { called, parameter, placeAt, wantedText, type Place } from "./luauAssist";
import type { LuauApi } from "./luauApi";
import { notAfter } from "./notAfter";

/** The kinds of name `graph.uses` knows. */
export type EngineKind = "part" | "field" | "thing" | "event" | "action" | "tuning";

export type GameName =
  | { kind: EngineKind; name: string; part?: string; from: number; to: number }
  /** A file of the game, by its path from the project file's folder. */
  | { kind: "file"; name: string; from: number; to: number }
  /** A name the script declares, and where. */
  | { kind: "local"; name: string; from: number; to: number; at: number }
  /** A member of a library the script holds: the library's file and the path inside it. */
  | { kind: "member"; name: string; library: string; path: string; from: number; to: number };

/** A text that is a path to a file the game loads. */
const FILE = /^[\w./ -]+\.(png|jpe?g|wav|ogg|toml|luau|cs|glb|gltf|ttf|otf)$/i;
const WORD = /\w/;

/** Where the text the place is in ends: its closing quote, or the line's end. */
function textEnd(source: string, from: number): number {
  const quote = source[from - 1];
  let i = from;
  while (i < source.length && source[i] !== quote && source[i] !== "\n") i += source[i] === "\\" ? 2 : 1;
  return Math.min(i, source.length);
}

function inText(api: LuauApi, source: string, place: Place): GameName | null {
  const from = place.text!.from;
  const to = textEnd(source, from);
  const name = source.slice(from, to);
  if (!name) return null;
  const wanted = wantedText(api, { ...place, text: { from, value: "" } });
  if (wanted?.kind === "components") return { kind: "part", name, from, to };
  if (wanted?.kind === "fields") return { kind: "field", name, part: wanted.component.name, from, to };
  if (wanted?.kind === "names") {
    if (wanted.list === "actions") return { kind: "action", name, from, to };
    if (wanted.list === "entities") return { kind: "thing", name, from, to };
    return { kind: "file", name, from, to };
  }
  const frame = place.frames.at(-1);
  const f = frame?.kind === "call" ? called(api, place, frame.callee) : null;
  if (f && parameter(f, frame!.index)?.name === "event") return { kind: "event", name, from, to };
  // `input.held(0, "jump")`: the player first, as scripts older than the action-first order write it.
  if (f && f.name.startsWith("input.") && api.names.actions.includes(name)) return { kind: "action", name, from, to };
  return FILE.test(name) ? { kind: "file", name, from, to } : null;
}

/** The declaration that is the name at `from` itself: `local x`, a parameter, `function f`. */
function declaredHere(source: string, name: string, from: number): { at: number } | undefined {
  // A name is in sight once the character after it is read.
  const after = placeAt(source, Math.min(source.length, from + name.length + 1)).names.get(name);
  return after?.at === from ? after : undefined;
}

/** The game's name at `pos` of a script, when the place names one. */
export function gameNameAt(api: LuauApi, source: string, pos: number): GameName | null {
  // A text: what the place inside its quotes names.
  const before = placeAt(source, pos);
  if (before.comment) return null;
  if (before.text) return inText(api, source, before);
  // A name, with the dots before it: `tuning.speed`, `kit.approach`.
  let from = pos;
  while (from > 0 && /[\w.]/.test(source[from - 1]!)) from--;
  let to = pos;
  while (to < source.length && WORD.test(source[to]!)) to++;
  while (from < to && !/[A-Za-z_]/.test(source[from]!)) from++;
  if (from >= to) return null;
  const whole = source.slice(from, to);
  // A method's name after `:`, or a field after a value's `.`, is no name the game has.
  if (/[:\])]\s*$/.test(source.slice(Math.max(0, from - 4), from))) return null;
  const place = placeAt(source, from);
  if (place.comment || place.text) return null;
  const dot = whole.indexOf(".");
  const head = dot < 0 ? whole : whole.slice(0, dot);
  const declared = place.names.get(head) ?? declaredHere(source, head, from);
  if (head === "tuning" && dot > 0 && !declared) {
    const name = whole.slice(dot + 1).split(".")[0]!;
    return name ? { kind: "tuning", name, from: from + dot + 1, to: from + dot + 1 + name.length } : null;
  }
  const library = dot > 0 ? place.libraries.get(head) : undefined;
  if (library !== undefined) {
    // The part of the name the pointer is on, and the path to it.
    const end = whole.indexOf(".", pos - from);
    const path = whole.slice(dot + 1, end < 0 ? undefined : end);
    const start = from + whole.lastIndexOf(".", pos - from - 1) + 1;
    if (pos - from <= dot) return { kind: "local", name: head, from, to: from + dot, at: declared!.at };
    return {
      kind: "member",
      name: path.split(".").at(-1)!,
      library,
      path,
      from: start,
      to: from + dot + 1 + path.length,
    };
  }
  if (dot > 0 && pos - from > dot) return null;
  if (!declared) return null;
  return { kind: "local", name: head, from, to: from + head.length, at: declared.at };
}

/**
 * Every place in the script that is the name the script declared at `at`: the declaration and
 * each use that the same declaration is the one in sight of, never a text, a comment or a
 * field of a table (`x.name`).
 */
export function localUses(source: string, name: string, at: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  for (const m of notAfter(source, new RegExp(`${name}(?!\\w)`, "g"), /[\w.:]/)) {
    const from = m.index;
    const place = placeAt(source, from);
    if (place.comment || place.text) continue;
    // Another declaration of the name is another name, though the first is still in sight there.
    if (from !== at && declaredHere(source, name, from)) continue;
    if (from === at || place.names.get(name)?.at === at) out.push({ from, to: from + name.length });
  }
  return out;
}

/** Where a library's text declares the member at `path` (`approach`, `ease.linear`), when it does. */
export function memberIn(library: string, path: string): number | null {
  const name = path.split(".").at(-1)!;
  const dotted = path.replace(/\./g, "\\.");
  const ways = [
    new RegExp(`function\\s+\\w+\\.${dotted}\\s*\\(`),
    new RegExp(`(?:local\\s+)?function\\s+${name}\\s*\\(`),
    new RegExp(`^[ \\t]*(?:local\\s+)?(?:\\w+\\.)?${dotted}\\s*=`, "m"),
    new RegExp(`^[ \\t]*${name}\\s*=`, "m"),
  ];
  for (const way of ways) {
    const m = way.exec(library);
    if (m) return m.index + m[0].lastIndexOf(name);
  }
  return null;
}

/** A name a script can be given in place of another: a Luau name. */
export const LUAU_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
