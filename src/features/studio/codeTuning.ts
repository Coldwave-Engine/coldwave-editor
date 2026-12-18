/**
 * A tuning number in the text (code frame 1): where a script names `tuning.speed`, the value the
 * game runs with now stands after the name, as the engine's door answers it; in the project
 * file, a `[tuning]` number that runs at another value than the line writes says so after it.
 * ⌥ and a drag on the name, on its value or on the project file's number scrubs it: the game
 * takes each notch at once through `studio.tuning.set`, as the game card's drag does, and no
 * file is written ("Write it" in the card writes it). With ⌥ held the pointer says so over a
 * number that scrubs; anywhere else in the text ⌥ and a drag is the editor's own (a block
 * selection). A name the game does not tune is not marked.
 */
import { Prec, StateEffect, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { tuningLines, tuningNames } from "./codeAt";
import { numberText } from "./gameSaid";
import { useStudio } from "./store";
import { isAhead, moved, useTuning, type Tuned } from "./tuning";

/** A drag moves the number one notch every this many pixels, as the game card's does. */
const NOTCH_PX = 4;

/** The number being scrubbed now, in any text: its name. */
let scrubbing: string | null = null;
const retune = StateEffect.define<null>();

class Value extends WidgetType {
  constructor(
    readonly name: string,
    readonly text: string,
    /** In the project file: the line writes another number than the game runs with. */
    readonly runs: boolean,
    readonly scrubbed: boolean,
    /** In a script: the game runs it at another value than the project file writes (the frame's ◆). */
    readonly ahead = false,
  ) {
    super();
  }
  eq(other: Value) {
    return (
      other.name === this.name &&
      other.text === this.text &&
      other.runs === this.runs &&
      other.scrubbed === this.scrubbed &&
      other.ahead === this.ahead
    );
  }
  toDOM() {
    const chip = document.createElement("span");
    chip.className = "cm-studio-tuned-value";
    chip.dataset.tuning = this.name;
    if (this.scrubbed) chip.dataset.scrubbing = "";
    chip.title = tx`tuning.${this.name} runs at ${this.text} now · ⌥ and drag to change it while the game runs`;
    if (this.runs) {
      const words = document.createElement("span");
      words.className = "cm-studio-tuned-runs";
      words.textContent = tx("runs at");
      chip.append(words, " ");
    }
    const number = document.createElement("span");
    number.className = "cm-studio-tuned-number";
    number.textContent = this.text;
    chip.append(number);
    if (this.ahead) {
      const mark = document.createElement("span");
      mark.className = "cm-studio-tuned-ahead";
      mark.textContent = "◆";
      mark.setAttribute("aria-label", tx("set while the game runs"));
      chip.append(mark);
    }
    return chip;
  }
  ignoreEvent(e: Event) {
    // A press with ⌥ is the scrub's (the text's own handler takes it); any other is the text's.
    return !(e instanceof MouseEvent && e.altKey);
  }
}

/** The marks of `view`'s text: each tuned name or number, and the value it runs at. */
function marksOf(view: EditorView, path: string): DecorationSet {
  const project = !/\.luau$/.test(path);
  if (project && path !== useStudio.getState().project) return Decoration.none;
  const values = useTuning.getState().values ?? [];
  const known = new Map(values.map((t) => [t.name, t]));
  if (known.size === 0) return Decoration.none;
  const doc = view.state.doc;
  const marks: Range<Decoration>[] = [];
  const mark = (from: number, to: number, tuned: Tuned, runs: boolean | null) => {
    const scrubbed = scrubbing === tuned.name;
    marks.push(
      Decoration.mark({
        class: scrubbed ? "cm-studio-tuned cm-studio-tuned-scrubbing" : "cm-studio-tuned",
        attributes: { "data-tuning": tuned.name },
      }).range(from, to),
    );
    if (runs === false) return;
    const widget = new Value(
      tuned.name,
      numberText(tuned.value),
      runs === true,
      scrubbed,
      runs === null && isAhead(tuned),
    );
    marks.push(Decoration.widget({ widget, side: 1 }).range(to));
  };
  if (project) {
    for (const [n, at] of tuningLines(doc.toString())) {
      const tuned = known.get(at.name);
      if (!tuned || n > doc.lines) continue;
      const line = doc.line(n);
      const written = Number(line.text.slice(at.from, at.to).replace(/_/g, ""));
      mark(line.from + at.from, line.from + at.to, tuned, written !== tuned.value);
    }
  } else {
    for (const { from, to } of view.visibleRanges) {
      for (let pos = from; pos <= to;) {
        const line = doc.lineAt(pos);
        for (const one of tuningNames(line.text)) {
          const tuned = known.get(one.name);
          if (tuned) mark(line.from + one.from, line.from + one.to, tuned, null);
        }
        pos = line.to + 1;
      }
    }
  }
  return Decoration.set(marks, true);
}

/** Scrubs the number `name` from a press at `x`, until the button is let go. */
function scrub(view: EditorView, name: string, x: number) {
  const tuned = useTuning.getState().values?.find((t) => t.name === name);
  if (!tuned) return;
  const from = tuned.value;
  let notches = 0;
  scrubbing = name;
  // The pointer says it scrubs wherever it goes while the button is held.
  const cursor = document.body.style.cursor;
  document.body.style.cursor = "ew-resize";
  view.dispatch({ effects: retune.of(null) });
  const onMove = (e: MouseEvent) => {
    const now = Math.round((e.clientX - x) / NOTCH_PX);
    if (now === notches) return;
    notches = now;
    const one = useTuning.getState().values?.find((t) => t.name === name) ?? tuned;
    const to = moved(one, from, notches);
    if (to !== one.value) void executeAction("studio.tuning.set", { name, value: to });
  };
  const onUp = () => {
    window.removeEventListener("mousemove", onMove, true);
    window.removeEventListener("mouseup", onUp, true);
    scrubbing = null;
    document.body.style.cursor = cursor;
    view.dispatch({ effects: retune.of(null) });
  };
  window.addEventListener("mousemove", onMove, true);
  window.addEventListener("mouseup", onUp, true);
}

const look = EditorView.theme({
  // The value after a name: 11 in the code face, the third ink, on the second surface.
  ".cm-studio-tuned-value": {
    display: "inline-block",
    marginLeft: "6px",
    padding: "0 5px",
    borderRadius: "3px",
    background: "var(--s2)",
    color: "var(--ink3)",
    font: "400 11px/16px var(--mn)",
    verticalAlign: "baseline",
    cursor: "default",
  },
  ".cm-studio-tuned-ahead": { marginLeft: "3px", fontSize: "8px", verticalAlign: "1px" },
  ".cm-studio-tuned-runs": { font: "400 10.5px/16px var(--ui)", color: "var(--ink4)" },
  // While it is scrubbed it is the one thing moving: the first ink, outlined in the second.
  ".cm-studio-tuned-value[data-scrubbing]": {
    color: "var(--ink)",
    boxShadow: "inset 0 0 0 1px var(--ink2)",
  },
  ".cm-studio-tuned-scrubbing": { textDecoration: "underline dotted var(--ink3)", textUnderlineOffset: "3px" },
  // ⌥ held: what scrubs says so.
  "&.cm-studio-alt .cm-studio-tuned, &.cm-studio-alt .cm-studio-tuned-value": { cursor: "ew-resize" },
});

/** The tuning numbers of a text at `path`: a script's, or the project file's. */
export function tuningInline(path: string): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      private readonly stop: () => void;
      constructor(readonly view: EditorView) {
        this.decorations = marksOf(view, path);
        const offValues = useTuning.subscribe((s, was) => {
          if (s.values !== was.values) queueMicrotask(() => view.dispatch({ effects: retune.of(null) }));
        });
        const alt = (e: KeyboardEvent) => view.dom.classList.toggle("cm-studio-alt", e.altKey);
        const off = () => view.dom.classList.remove("cm-studio-alt");
        window.addEventListener("keydown", alt, true);
        window.addEventListener("keyup", alt, true);
        window.addEventListener("blur", off);
        this.stop = () => {
          offValues();
          window.removeEventListener("keydown", alt, true);
          window.removeEventListener("keyup", alt, true);
          window.removeEventListener("blur", off);
        };
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged || u.transactions.some((t) => t.effects.some((e) => e.is(retune))))
          this.decorations = marksOf(u.view, path);
      }
      destroy() {
        this.stop();
      }
    },
    { decorations: (v) => v.decorations },
  );
  // Before the editor's own press, which with ⌥ starts a block selection.
  const press = Prec.highest(
    EditorView.domEventHandlers({
      mousedown(e, view) {
        if (e.button !== 0 || !e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return false;
        const on = (e.target as Element | null)?.closest?.("[data-tuning]");
        const name = on instanceof HTMLElement && view.dom.contains(on) ? on.dataset.tuning : undefined;
        if (!name) return false;
        e.preventDefault();
        scrub(view, name, e.clientX);
        return true;
      },
    }),
  );
  return [plugin, press, look];
}
