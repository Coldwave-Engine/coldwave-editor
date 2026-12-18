/**
 * At a stop, the values beside the lines that made them (code frame 2): in the function the stop
 * shows, each line from its head to the stopped line that names a local or takes a parameter says
 * that name's value as the engine holds it now ("slime = slime_1   dt = 0.0167", "x = 29.8"),
 * after the line's own text, in the third ink. The values are the stop's own (the Stopped panel's
 * "Values in …"); nothing is asked of the engine here. What a line last wrote to a part's field
 * stays at the line's right end (lineWrote.ts).
 */
import { type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { usePause, type Pause } from "./pause";

/** The names a line of Luau gives a value to: a function's parameters, a `local`'s names, an assignment's target. */
export function namesOf(text: string): string[] {
  const head = text.match(/\bfunction\b[^(]*\(([^)]*)\)/);
  if (head) {
    return head[1]!
      .split(",")
      .map((p) => p.trim().replace(/:.*$/, "").trim())
      .filter((p) => /^[A-Za-z_]\w*$/.test(p));
  }
  const local = text.match(/^\s*local\s+(?!function\b)([^=]+?)\s*=/);
  if (local) {
    return local[1]!
      .split(",")
      .map((p) => p.trim().replace(/:.*$/, "").trim())
      .filter((p) => /^[A-Za-z_]\w*$/.test(p));
  }
  const set = text.match(/^\s*([A-Za-z_]\w*)\s*(?:[-+*/]|\.\.)?=(?!=)/);
  return set ? [set[1]!] : [];
}

/** The line (from 1) the function named `name` starts at, at or above `line`; null when not found. */
export function functionStart(lines: readonly string[], line: number, name: string): number | null {
  const short = name.replace(/^.*[.:]/, "");
  for (let n = Math.min(line, lines.length); n >= 1; n--) {
    const head = lines[n - 1]!.match(/\bfunction\s+([\w.:]+)\s*\(/);
    if (head && (!short || head[1]!.replace(/^.*[.:]/, "") === short)) return n;
  }
  return null;
}

/** Each line of the shown function, up to the stop, with the words of its values. */
export function stopValueLines(pause: Pause, path: string, lines: readonly string[]): Map<number, string> {
  const frame = pause.frames[pause.frame];
  const out = new Map<number, string>();
  if (!frame || frame.file !== path || !frame.name || frame.line > lines.length) return out;
  const start = functionStart(lines, frame.line, frame.name);
  if (start === null) return out;
  const held = new Map(pause.values.map((v) => [v.name, v.value]));
  for (let n = start; n < frame.line; n++) {
    const said = namesOf(lines[n - 1]!)
      .filter((name) => held.has(name))
      .map((name) => `${name} = ${held.get(name)}`);
    if (said.length) out.set(n, said.join("   "));
  }
  return out;
}

class Values extends WidgetType {
  constructor(readonly words: string) {
    super();
  }
  eq(other: Values) {
    return other.words === this.words;
  }
  toDOM() {
    const said = document.createElement("span");
    said.className = "cm-studio-stopvalue";
    said.textContent = this.words;
    return said;
  }
  ignoreEvent() {
    return true;
  }
}

function marksOf(view: EditorView, path: string): DecorationSet {
  const pause = usePause.getState().pause;
  if (!pause) return Decoration.none;
  const doc = view.state.doc;
  const lines = doc.toString().split("\n");
  const marks: Range<Decoration>[] = [];
  for (const [n, words] of stopValueLines(pause, path, lines)) {
    if (n <= doc.lines) marks.push(Decoration.widget({ widget: new Values(words), side: 1 }).range(doc.line(n).to));
  }
  return Decoration.set(marks, true);
}

// After the line's text, as the frame sets them: 11 in the code face, the third ink, 24 after the code.
const look = EditorView.theme({
  ".cm-studio-stopvalue": {
    marginLeft: "24px",
    color: "var(--ink3)",
    font: "400 11px/18px var(--mn)",
    whiteSpace: "pre",
  },
});

/** While a script is stopped in `path`, its values beside the lines that made them. */
export function stopValues(path: string): Extension {
  return [
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        private readonly stop: () => void;
        constructor(readonly view: EditorView) {
          this.decorations = marksOf(view, path);
          this.stop = usePause.subscribe(() => queueMicrotask(() => view.dispatch({})));
        }
        update(u: ViewUpdate) {
          this.decorations = marksOf(u.view, path);
        }
        destroy() {
          this.stop();
        }
      },
      { decorations: (v) => v.decorations },
    ),
    look,
  ];
}
