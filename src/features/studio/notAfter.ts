/**
 * Every match of `pattern` (a global regex) whose first character does not follow a character
 * `before` accepts, tried at every position as a lookbehind would be. WebKit before 16.4 cannot
 * parse a lookbehind, and the app runs in the system's WebKit (src/platform/webkitCompatibility.test.ts).
 */
export function* notAfter(text: string, pattern: RegExp, before: RegExp): Generator<RegExpExecArray> {
  const re = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g");
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > 0 && before.test(text[m.index - 1]!)) {
      re.lastIndex = m.index + 1;
      continue;
    }
    if (m[0] === "") re.lastIndex++;
    yield m;
  }
}

/** The first match `notAfter` gives, or null. */
export function firstNotAfter(text: string, pattern: RegExp, before: RegExp): RegExpExecArray | null {
  for (const m of notAfter(text, pattern, before)) return m;
  return null;
}
