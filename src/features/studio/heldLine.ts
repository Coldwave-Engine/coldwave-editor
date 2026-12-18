/**
 * In Code, a script the game is held at says why on its own line: the engine's words at the
 * end of the line it stopped at, in the failure colour, while the game stays in view beside.
 */
import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType } from "@codemirror/view";
import { holds, sentenceEnd, stopOf } from "./stop";
import { useStudio } from "./store";

interface Said {
  /** From 1. */
  line: number;
  text: string;
}

const setSaid = StateEffect.define<Said | null>();

/** What the stop says on a line of `path`, when the game is held at a line of that file. */
function saidIn(path: string): Said | null {
  const state = useStudio.getState();
  const stop = stopOf(state);
  if (!holds(stop, state.picture !== null) || stop.file !== path || stop.line === null) return null;
  return { line: stop.line + 1, text: sentenceEnd(stop.message) };
}

class Words extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(other: Words) {
    return other.text === this.text;
  }
  toDOM() {
    const words = document.createElement("span");
    words.className = "cm-studio-held";
    words.setAttribute("role", "note");
    words.textContent = this.text;
    return words;
  }
}

const look = EditorView.theme({
  ".cm-studio-held": {
    marginLeft: "24px",
    color: "var(--red)",
    font: "400 11px/16px var(--ui)",
    whiteSpace: "nowrap",
  },
});

export function heldLine(path: string): Extension {
  const field = StateField.define<Said | null>({
    create: () => saidIn(path),
    update(said, tr) {
      for (const e of tr.effects) if (e.is(setSaid)) return e.value;
      return said;
    },
    provide: (f) =>
      EditorView.decorations.compute([f], (state) => {
        const said = state.field(f);
        if (!said || said.line > state.doc.lines) return Decoration.none;
        const end = state.doc.line(said.line).to;
        return Decoration.set([Decoration.widget({ widget: new Words(said.text), side: 1 }).range(end)]);
      }),
  });
  const follow = ViewPlugin.fromClass(
    class {
      private gone = false;
      private readonly stop: () => void;
      constructor(readonly view: EditorView) {
        this.stop = useStudio.subscribe(() => this.refresh());
        this.refresh();
      }
      refresh() {
        queueMicrotask(() => {
          if (this.gone) return;
          const said = saidIn(path);
          const was = this.view.state.field(field);
          if (said?.line !== was?.line || said?.text !== was?.text) this.view.dispatch({ effects: setSaid.of(said) });
        });
      }
      destroy() {
        this.gone = true;
        this.stop();
      }
    },
  );
  return [field, follow, look];
}
