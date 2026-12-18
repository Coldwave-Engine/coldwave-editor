/**
 * How a Luau file is coloured and indented. Lua's mode reads Luau wrongly in the places
 * the two differ: `continue`, `type` and `export`, texts between backticks, numbers with
 * `_` or `0b`, and an `if` inside an expression, which has no `end` and so pushed every
 * line after it one step to the right.
 */
import type { StreamParser, StringStream } from "@codemirror/language";

const KEYWORDS = new Set(
  "and break do else elseif end for function if in local not or repeat return then until while".split(" "),
);
const ATOMS = new Set(["true", "false", "nil"]);
/** What Luau itself gives a sandboxed script. */
const STANDARD = new Set(
  "assert error ipairs next pairs pcall select tonumber tostring type typeof unpack table string math bit32 utf8 buffer vector coroutine".split(
    " ",
  ),
);

interface LuauState {
  /** The long bracket a text or comment is inside: its level, and which of the two it is. */
  long: { level: number; style: "string" | "comment" } | null;
  /** The quote of a text that runs on to the next line (after a `\`). */
  quote: string | null;
  depth: number;
  /** The next name is a type's or a function's own. */
  naming: "type" | "function" | null;
  /** The token before on the line, to tell a statement's `if` from an expression's. */
  before: string;
  /** An `if` inside an expression was read on this line: its `else if` is part of it. */
  inner: boolean;
}

/** After these an `if` is a value: `x = if a then b else c`. */
const VALUE_NEXT = new Set("= ( , { [ return and or not + - * / % ^ . < > ~ #".split(" "));

function longBracket(stream: StringStream, state: LuauState): string {
  const close = `]${"=".repeat(state.long!.level)}]`;
  const style = state.long!.style;
  const at = stream.string.indexOf(close, stream.pos);
  if (at < 0) stream.skipToEnd();
  else {
    stream.pos = at + close.length;
    state.long = null;
  }
  return style;
}

function quoted(stream: StringStream, state: LuauState): string {
  const quote = state.quote!;
  let escaped = false;
  let ch: string | void;
  while ((ch = stream.next()) != null) {
    if (ch === quote && !escaped) {
      state.quote = null;
      return "string";
    }
    escaped = !escaped && ch === "\\";
  }
  // Only a text between backticks, or one that ends its line with `\`, goes on.
  if (!escaped && quote !== "`") state.quote = null;
  return "string";
}

function token(stream: StringStream, state: LuauState): string | null {
  if (state.long) return longBracket(stream, state);
  if (state.quote) return quoted(stream, state);
  if (stream.sol()) {
    state.before = "";
    state.inner = false;
  }
  if (stream.eatSpace()) return null;
  if (stream.match("--")) {
    const long = stream.match(/^\[(=*)\[/) as RegExpMatchArray | null;
    if (long) {
      state.long = { level: long[1]!.length, style: "comment" };
      return longBracket(stream, state);
    }
    stream.skipToEnd();
    return "comment";
  }
  const long = stream.match(/^\[(=*)\[/) as RegExpMatchArray | null;
  if (long) {
    state.long = { level: long[1]!.length, style: "string" };
    return longBracket(stream, state);
  }
  const ch = stream.peek()!;
  if (ch === '"' || ch === "'" || ch === "`") {
    stream.next();
    state.quote = ch;
    state.before = "";
    return quoted(stream, state);
  }
  if (
    stream.match(/^0[xX][0-9a-fA-F_]+/) ||
    stream.match(/^0[bB][01_]+/) ||
    stream.match(/^\d[\d_]*(\.[\d_]*)?([eE][+-]?\d+)?/) ||
    stream.match(/^\.\d[\d_]*([eE][+-]?\d+)?/)
  ) {
    state.before = "";
    return "number";
  }
  const word = stream.match(/^[A-Za-z_]\w*/) as RegExpMatchArray | null;
  if (word) {
    const name = word[0];
    const before = state.before;
    state.before = name;
    if (state.naming) {
      const style = state.naming === "type" ? "type" : "def";
      // `function physics.step()` names the last part.
      if (!stream.match(/^\s*[.:]/, false)) state.naming = null;
      return state.naming ? "variable" : style;
    }
    if (KEYWORDS.has(name)) {
      if (name === "function" || name === "repeat" || name === "do") state.depth++;
      // An `if` that is a statement has an `end`; one inside an expression has none.
      else if (name === "if") {
        if (VALUE_NEXT.has(before) || (state.inner && (before === "then" || before === "else"))) state.inner = true;
        else state.depth++;
      } else if (name === "end" || name === "until") state.depth--;
      if (name === "function" && stream.match(/^\s*[A-Za-z_]/, false)) state.naming = "function";
      return "keyword";
    }
    if (ATOMS.has(name)) return "atom";
    // Words Luau reads as keywords only where a statement can use them so.
    if (name === "continue" && stream.match(/^\s*($|;|--|end\b)/, false)) return "keyword";
    if (name === "export" && stream.match(/^\s+type\s/, false)) return "keyword";
    if (name === "type" && (before === "" || before === "export") && stream.match(/^\s+[A-Za-z_]/, false)) {
      state.naming = "type";
      return "keyword";
    }
    if (before !== "." && STANDARD.has(name)) return "builtin";
    return "variable";
  }
  stream.next();
  if (ch === "(" || ch === "{" || ch === "[") state.depth++;
  else if (ch === ")" || ch === "}" || ch === "]") state.depth--;
  state.before = ch;
  return /[+\-*/%^#=<>~.:&|?]/.test(ch) ? "operator" : null;
}

export const luauMode: StreamParser<LuauState> = {
  name: "luau",
  startState: () => ({ long: null, quote: null, depth: 0, naming: null, before: "", inner: false }),
  token,
  indent(state, textAfter, context) {
    if (state.long || state.quote) return null;
    const closing = /^\s*(?:end\b|until\b|else\b|elseif\b|\)|\}|\])/.test(textAfter);
    return context.unit * Math.max(0, state.depth - (closing ? 1 : 0));
  },
  languageData: {
    indentOnInput: /^\s*(?:end|until|else|elseif|\)|\}|\])$/,
    commentTokens: { line: "--", block: { open: "--[[", close: "]]" } },
    closeBrackets: { brackets: ["(", "[", "{", '"', "'", "`"] },
  },
};
