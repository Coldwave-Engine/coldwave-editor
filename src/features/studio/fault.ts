/**
 * What the engine's refusal of a game names, found in the game's own text (home.html, frame
 * w6): its first sentence apart from the rest, the name it quotes on the line it gives, and
 * the parts of the thing that line is written in. Nothing here is guessed: a name is marked
 * only where the engine quotes it and the line holds it.
 */

/** The engine's words as a headline and what follows: split after the first sentence. */
export function firstSentence(words: string): [string, string] {
  let quoted = false;
  for (let i = 0; i < words.length; i++) {
    const c = words[i];
    if (c === "`") quoted = !quoted;
    else if (!quoted && (c === "." || c === "!" || c === "?") && /\s/.test(words[i + 1] ?? "") && words[i + 2])
      return [words.slice(0, i + 1), words.slice(i + 1).trim()];
  }
  return [words, ""];
}

/** The names the engine puts between backticks, in the order it says them. */
export function quotedNames(message: string): string[] {
  return [...message.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
}

/**
 * Where on `text` the engine's quoted name stands, as [from, to): the first name it quotes
 * that the line holds whole. Null when it quotes none of the line's.
 */
export function faultSpan(text: string, message: string): [number, number] | null {
  for (const name of quotedNames(message)) {
    for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
      const [before, after] = [text[at - 1] ?? " ", text[at + name.length] ?? " "];
      if (!/[A-Za-z0-9_]/.test(before) && !/[A-Za-z0-9_]/.test(after)) return [at, at + name.length];
    }
  }
  return null;
}

/** One `key = value` of a part, as written. */
export interface TextField {
  key: string;
  value: string;
  /** The line it is written on, from zero. */
  line: number;
}

/** A part of a thing as its table writes it: `Sprite = { image = "a.png" }`, or a table of its own. */
export interface TextPart {
  name: string;
  /** What follows the `=`, as written; empty for a table of its own. */
  value: string;
  line: number;
  fields: TextField[];
}

/** The `key = value` pairs of an inline table, split at its own commas. */
function inlineFields(value: string, line: number): TextField[] {
  const inner = /^\{([\s\S]*)\}$/.exec(value.trim())?.[1];
  if (inner === undefined) return [];
  const pairs: string[] = [];
  let [depth, quote, from] = [0, "", 0];
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]!;
    if (quote) {
      if (c === quote && inner[i - 1] !== "\\") quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") depth--;
    else if (c === "," && depth === 0) {
      pairs.push(inner.slice(from, i));
      from = i + 1;
    }
  }
  pairs.push(inner.slice(from));
  return pairs.flatMap((pair) => {
    const at = pair.indexOf("=");
    const key = at === -1 ? "" : pair.slice(0, at).trim();
    return key ? [{ key, value: pair.slice(at + 1).trim(), line }] : [];
  });
}

/**
 * The parts of the thing `name` in a scene file's lines: every `key = value` of its table
 * (`[name]`), and every table of its own (`[name.Part]`) with the pairs under it.
 */
export function partsOf(lines: readonly string[], name: string): TextPart[] {
  const parts: TextPart[] = [];
  let inThing = false;
  let own: TextPart | null = null;
  let quoted = false;
  lines.forEach((text, line) => {
    const was = quoted;
    if ((text.split('"""').length - 1) % 2 === 1) quoted = !quoted;
    if (was) return;
    const table = /^\s*\[([A-Za-z0-9_-]+)(?:\.([A-Za-z0-9_-]+))?\]\s*(?:#.*)?$/.exec(text);
    if (table) {
      inThing = table[1] === name;
      own = inThing && table[2] ? { name: table[2], value: "", line, fields: [] } : null;
      if (own) parts.push(own);
      return;
    }
    const pair = /^\s*([A-Za-z0-9_-]+)\s*=\s*(.*?)\s*$/.exec(text);
    if (!inThing || !pair) return;
    const [, key, value] = pair;
    if (own) own.fields.push({ key: key!, value: value!, line });
    else parts.push({ name: key!, value: value!, line, fields: inlineFields(value!, line) });
  });
  return parts;
}
