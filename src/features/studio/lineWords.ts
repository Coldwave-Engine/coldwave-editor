/** A line of Luau split into words of a kind, to draw a stopped script's lines as the editor does. */

/** Words a source line is drawn with: Luau's own words, strings, numbers and the rest. */
export type Token = { text: string; kind: "k" | "s" | "n" | "c" | null };

const KEYWORDS = new Set([
  "and",
  "break",
  "do",
  "else",
  "elseif",
  "end",
  "false",
  "for",
  "function",
  "if",
  "in",
  "local",
  "nil",
  "not",
  "or",
  "repeat",
  "return",
  "then",
  "true",
  "until",
  "while",
  "continue",
  "type",
  "export",
]);

/** A line of Luau in words of a kind, for drawing it plainly: no meaning is read from it. */
export function tokens(line: string): Token[] {
  const out: Token[] = [];
  const push = (text: string, kind: Token["kind"]) => {
    const last = out.at(-1);
    if (last && last.kind === kind) last.text += text;
    else out.push({ text, kind });
  };
  let i = 0;
  while (i < line.length) {
    const rest = line.slice(i);
    const comment = rest.match(/^--.*/);
    const string = rest.match(/^"(?:[^"\\]|\\.)*"?|^'(?:[^'\\]|\\.)*'?/);
    const number = rest.match(/^\d+(?:\.\d+)?/);
    const word = rest.match(/^[A-Za-z_][A-Za-z0-9_]*/);
    if (comment) {
      push(comment[0], "c");
      break;
    }
    if (string) {
      push(string[0], "s");
      i += string[0].length;
    } else if (number) {
      push(number[0], "n");
      i += number[0].length;
    } else if (word) {
      push(word[0], KEYWORDS.has(word[0]) ? "k" : null);
      i += word[0].length;
    } else {
      push(rest[0]!, null);
      i += 1;
    }
  }
  return out;
}
