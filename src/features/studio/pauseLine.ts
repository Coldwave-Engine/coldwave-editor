/**
 * In Code, the line a script is stopped at, in the colour the editor gives the line a
 * debugger holds; with another function picked on the card, that function's line. A new stop's
 * line is brought into view.
 */
import { RangeSet, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, gutterLineClass, ViewPlugin } from "@codemirror/view";
import { closeCallHelp } from "./callHelpClose";
import { usePause } from "./pause";

const setLine = StateEffect.define<number | null>();

/** The line (from 1) of `path` the shown function of the stop is at, when it is in that file. */
function lineIn(path: string): number | null {
  const pause = usePause.getState().pause;
  const frame = pause?.frames[pause.frame];
  return frame && frame.file === path ? frame.line : null;
}

/* The frame's stopped line: the ground of a stop, its number in the first ink, and before the
   number the red mark of "here" (10 by 9, centred in the gutter's first 20). */
const look = EditorView.theme({
  ".cm-line.cm-studio-stopped": { "--openidea-line-bg": "var(--s4)", backgroundColor: "var(--s4)" },
  ".cm-lineNumbers .cm-gutterElement.cm-studio-stopped-number": {
    position: "relative",
    backgroundColor: "var(--s4)",
    color: "var(--ink)",
  },
  ".cm-lineNumbers .cm-studio-stopped-number::before": {
    position: "absolute",
    top: "calc(50% - 4.5px)",
    left: "5px",
    width: "10px",
    height: "9px",
    background: "var(--red)",
    clipPath: "polygon(0 0, 55% 0, 100% 50%, 55% 100%, 0 100%)",
    content: '""',
  },
});

/** Whether the line at `at` is whole in the editor's scrolled area. */
function inView(view: EditorView, at: number): boolean {
  const block = view.lineBlockAt(at);
  const area = view.scrollDOM.getBoundingClientRect();
  const y = view.documentTop + block.top;
  return y >= area.top && y + block.height <= area.bottom;
}

class Here extends GutterMarker {
  elementClass = "cm-studio-stopped-number";
}
const here = new Here();

export function stoppedLine(path: string): Extension {
  const field = StateField.define<number | null>({
    create: () => lineIn(path),
    update(line, tr) {
      for (const e of tr.effects) if (e.is(setLine)) return e.value;
      return line;
    },
    provide: (f) =>
      EditorView.decorations.compute([f], (state) => {
        const line = state.field(f);
        if (line === null || line < 1 || line > state.doc.lines) return Decoration.none;
        const mark = Decoration.line({ class: "cm-studio-stopped cm-openidea-lineBg" });
        return Decoration.set([mark.range(state.doc.line(line).from)]);
      }),
  });
  const number = gutterLineClass.compute([field], (state) => {
    const line = state.field(field);
    if (line === null || line < 1 || line > state.doc.lines) return RangeSet.empty;
    return RangeSet.of([here.range(state.doc.line(line).from)]);
  });
  const follow = ViewPlugin.fromClass(
    class {
      private gone = false;
      private readonly stop: () => void;
      constructor(readonly view: EditorView) {
        this.stop = usePause.subscribe(() => this.refresh());
        // A tab that was hidden kept its state while the stop moved on.
        this.refresh();
      }
      refresh() {
        queueMicrotask(() => {
          if (this.gone) return;
          const line = lineIn(path);
          if (line === this.view.state.field(field)) return;
          // A new stop's line is brought into view (centred when it was out of it): the stop is
          // read in the text, whether a breakpoint or an error put it there. The caret stays.
          const effects: StateEffect<unknown>[] = [setLine.of(line)];
          if (line !== null && line >= 1 && line <= this.view.state.doc.lines) {
            const at = this.view.state.doc.line(line).from;
            effects.push(EditorView.scrollIntoView(at, { y: inView(this.view, at) ? "nearest" : "center" }));
            // The parameters' card of the call the caret was in would stand over the line above the stop.
            effects.push(closeCallHelp.of(null));
          }
          this.view.dispatch({ effects });
        });
      }
      destroy() {
        this.gone = true;
        this.stop();
      }
    },
  );
  return [field, number, follow, look];
}
