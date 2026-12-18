/**
 * Keeps the lines level with their numbers when a row drawn between lines (a lens row above a
 * declaration, a note under a line) changes height after the editor measured it.
 *
 * The code editor reads the heights of what it drew only after it redraws something, or when its
 * content's own box changes height (@codemirror/view: ViewState.measure reads the lines and the rows
 * between them only with `mustMeasureContent` set or `contentDOMHeight` changed; a measure asked
 * for by `requestMeasure` alone reads neither). In a file shorter than the editor, the content's
 * box keeps the editor's height (`.cm-content { min-height: 100% }`), so a row that grows later,
 * by a font that arrives late or its text laid out again, is never read again: the lines below it
 * move down, and the numbers, which the gutter places by the heights it read, stay where they were.
 *
 * Here one watch per editor sees each such row's box, and when one changes height it redraws one
 * empty line mark, the editor's own way to have everything in view measured again. A change under
 * half a pixel is no change, and the editor is asked at most once a frame: a row that keeps
 * changing (an animation) costs one measure a frame, and a redraw that moves no row asks nothing,
 * so the asking ends.
 */
import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet } from "@codemirror/view";

const measureAgain = StateEffect.define<number>();
const empty = Decoration.line({});

/** An empty line mark that comes and goes: a change of decorations, which makes the editor redraw and measure. */
const nudged = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, tr) {
    let out = marks.map(tr.changes);
    for (const e of tr.effects)
      if (e.is(measureAgain)) out = out.size ? Decoration.none : Decoration.set(empty.range(e.value));
    return out;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** The rows between lines are the content's children that are neither a line nor the editor's own gap. */
const ROWS = ":scope > :not(.cm-line):not(.cm-gap)";

const watch = ViewPlugin.fromClass(
  class {
    private readonly heights = new WeakMap<Element, number>();
    private readonly watched = new Set<Element>();
    private readonly observer: ResizeObserver;

    constructor(readonly view: EditorView) {
      this.observer = new ResizeObserver((entries) => {
        let changed = false;
        for (const entry of entries) {
          const height = entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height;
          const was = this.heights.get(entry.target);
          this.heights.set(entry.target, height);
          // The first size of a row is the one the editor measured as it drew it.
          if (was !== undefined && Math.abs(was - height) > 0.5 && entry.target.isConnected) changed = true;
        }
        if (changed) this.askSoon();
      });
      this.watchRows();
    }

    private frame = 0;
    private gone = false;
    private asked = 0;

    /** Once a frame at most: the changes of one frame are one measure. */
    private askSoon() {
      if (this.frame) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        if (this.gone) return;
        // How many times this editor was asked, on its element: a test holds that a settled editor asks nothing.
        this.asked++;
        this.view.dom.dataset.rowMeasures = String(this.asked);
        const at = this.view.state.doc.lineAt(this.view.viewport.from).from;
        this.view.dispatch({ effects: measureAgain.of(at) });
      });
    }

    docViewUpdate() {
      this.watchRows();
    }

    private watchRows() {
      for (const row of this.watched)
        if (!row.isConnected) {
          this.observer.unobserve(row);
          this.watched.delete(row);
        }
      for (const row of this.view.contentDOM.querySelectorAll(ROWS))
        if (!this.watched.has(row)) {
          this.watched.add(row);
          this.observer.observe(row);
        }
    }

    destroy() {
      this.gone = true;
      cancelAnimationFrame(this.frame);
      this.observer.disconnect();
      this.watched.clear();
    }
  },
);

/** Every editor's: the rows between its lines are measured again when they change height. */
export const rowHeights: Extension = [nudged, watch];
