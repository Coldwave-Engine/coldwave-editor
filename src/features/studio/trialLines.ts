/**
 * In Code, a change on trial read in the text (code frame 3): where the file in front differs
 * from the kept one, the place is outlined in the colour of a hand that is not the person's,
 * under a head that says how many lines ("+2 −1") and that it is on trial; a line taken out
 * stands above in the quiet ink with its old number and "−", the lines put in on the second
 * surface with "+". The kept text is the host's (`trialText`); the lines are compared with the
 * text as the editor has it, so what is marked is what is in front. A head has the frame's two
 * buttons, and they do what the host can: it keeps and puts back a file, not a place in one, so
 * in a file that differs in one place they are "Not this one" and "Keep", and in a file that
 * differs in several they say they are the file's. The agent is named when the engine says whose
 * hand loaded the file again last (hands.ts); no title is drawn, since no one tells the host
 * what a change is for. A file that is not text is not marked.
 */
import { RangeSet, StateEffect, StateField, type Extension, type Text } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  GutterMarker,
  gutterLineClass,
  gutterWidgetClass,
  lineNumberWidgetMarker,
  ViewPlugin,
  WidgetType,
} from "@codemirror/view";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { registerEditorContribution } from "@/editor/api";
import { trialText } from "./door";
import { useAgents } from "@/features/agents/store";
import { changeBy, type ChangeBy } from "./changeBy";
import { useHandWrites } from "./hands";
import { useParty } from "./party";
import { projectFolder, relativeTo } from "./model";
import { useStudio } from "./store";
import { useTrial } from "./trial";
import { decidesPlaces } from "./trialPlace";
import { countsWords, hunksOf as placesOf, numberChange, type Hunk } from "./trialDiff";
import { diffLines } from "./trialFiles";

/** The kept text of the file in this editor; null: it is not on trial, or is not text. */
const setKept = StateEffect.define<string | null>();
/** The agent the file's change is by and what it called it, as JSON of a ChangeBy; null: nobody known. */
const setWho = StateEffect.define<string | null>();

/** What a head says the game is doing with its place's lines. */
function running(added: number, removed: number): string {
  if (added === 1) return tx("on trial: the game is running the new line");
  if (added === 2) return tx("on trial: the game is running the two new lines");
  if (added > 2) return tx`on trial: the game is running the ${added} new lines`;
  return removed === 1
    ? tx("on trial: the game is running without this line")
    : tx("on trial: the game is running without these lines");
}

/** `path` (a full path) as the game names it, when it is on trial. */
function onTrial(path: string): string | null {
  const { project } = useStudio.getState();
  const name = project ? relativeTo(projectFolder(project), path) : null;
  return name !== null && useTrial.getState().changes.some((c) => c.path === name) ? name : null;
}

class Head extends WidgetType {
  constructor(
    readonly hunk: Hunk,
    /** The file as the game names it: what the buttons decide. */
    readonly file: string | null,
    /** The file differs in more places than this one. */
    readonly several: boolean,
    /** Whose change it is and what the agent called it (JSON of a ChangeBy). */
    readonly who: string | null,
  ) {
    super();
  }
  eq(other: Head) {
    return (
      other.hunk.added === this.hunk.added &&
      other.hunk.removed.length === this.hunk.removed.length &&
      other.file === this.file &&
      other.several === this.several &&
      other.who === this.who
    );
  }
  toDOM() {
    const head = document.createElement("div");
    head.className = "cm-studio-trial-head";
    head.setAttribute("role", "note");
    const bar = document.createElement("div");
    if (this.who !== null) {
      const by = JSON.parse(this.who) as ChangeBy;
      const chip = document.createElement("span");
      chip.className = "cm-studio-trial-who";
      chip.dataset.tone = by.tone;
      chip.textContent = by.who;
      bar.append(chip);
      // What the agent called the edit, in a file it changed in one place: its words are the file's.
      if (by.title && !this.several) {
        const title = document.createElement("b");
        title.className = "cm-studio-trial-title";
        title.textContent = by.title;
        bar.append(title);
      }
    }
    const counts = document.createElement("span");
    counts.className = "cm-studio-trial-counts";
    counts.textContent = countsWords({ added: this.hunk.added, removed: this.hunk.removed.length });
    const says = document.createElement("span");
    says.className = "cm-studio-trial-says";
    says.textContent = running(this.hunk.added, this.hunk.removed.length);
    bar.append(counts, says);
    const file = this.file;
    if (file !== null) {
      // A host that decides a change by itself: the buttons are this change's. One that decides a
      // file as a whole: in a file that differs in several places the buttons say they are the file's.
      const place = this.several && decidesPlaces();
      const whole = this.several && !place;
      const one = {
        path: file,
        at: this.hunk.at,
        added: this.hunk.added,
        was: this.hunk.was,
        removed: this.hunk.removed.length,
      };
      const button = (cls: string, words: string, title: string, run: () => void) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = cls;
        b.textContent = words;
        b.title = title;
        b.addEventListener("mousedown", (e) => e.preventDefault());
        b.addEventListener("click", run);
        return b;
      };
      bar.append(
        button(
          "cm-studio-trial-not",
          whole ? tx("Not this file") : tx("Not this one"),
          place
            ? tx("These lines go back to how they were kept; what else is on trial stays there")
            : tx("This file goes back to how it was kept; what else is on trial stays there"),
          place
            ? () => void executeAction("studio.trial.putBackPlace", one)
            : () => void executeAction("studio.trial.putBackFile", { path: file }),
        ),
        button(
          "cm-studio-trial-keep",
          whole ? tx("Keep the file") : tx("Keep"),
          place
            ? tx("These lines are the game now; what else is on trial stays there")
            : tx("This file is the game now; what else is on trial stays there"),
          place
            ? () => void executeAction("studio.trial.keepPlace", one)
            : () => void executeAction("studio.trial.keepFile", { path: file }),
        ),
      );
    }
    head.append(bar);
    return head;
  }
  ignoreEvent() {
    return true;
  }
}

class Taken extends WidgetType {
  constructor(
    readonly text: string,
    /** The line's number in the kept text. */
    readonly number: number,
    readonly last: boolean,
    /** The number the line had where the change is one number; null otherwise. */
    readonly value: string | null = null,
  ) {
    super();
  }
  eq(other: Taken) {
    return (
      other.text === this.text && other.number === this.number && other.last === this.last && other.value === this.value
    );
  }
  toDOM() {
    const line = document.createElement("div");
    line.className = "cm-studio-trial-del";
    line.dataset.line = String(this.number);
    const text = document.createElement("span");
    text.textContent = this.text;
    line.append(text);
    if (this.last) line.append(label(tx("before"), this.value));
    return line;
  }
  ignoreEvent() {
    return true;
  }
}

class Foot extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const foot = document.createElement("div");
    foot.className = "cm-studio-trial-foot";
    return foot;
  }
}

class After extends WidgetType {
  constructor(readonly value: string | null = null) {
    super();
  }
  eq(other: After) {
    return other.value === this.value;
  }
  toDOM() {
    return label(tx("after"), this.value);
  }
}

/** A line's word at its right end, and before it the number the line has there when one changed. */
function label(says: string, value: string | null): HTMLElement {
  const words = document.createElement("span");
  words.className = "cm-studio-trial-label";
  if (value !== null) {
    const number = document.createElement("span");
    number.className = "cm-studio-trial-value";
    number.textContent = value.replace(/^-/, "−");
    words.append(number);
  }
  words.append(says);
  return words;
}

/** Beside a line put in or taken out: the outline's left edge on the numbers, the sign after them. */
class Edge extends GutterMarker {
  constructor(readonly elementClass: string) {
    super();
  }
}
const ADDED = new Edge("cm-studio-trial-g cm-studio-trial-g-add");
const TAKEN = new Edge("cm-studio-trial-g cm-studio-trial-g-del");

/** A taken-out line's number in the kept text, where the text's own numbers stand. */
class WasNumber extends GutterMarker {
  constructor(readonly number: number) {
    super();
  }
  eq(other: WasNumber) {
    return other.number === this.number;
  }
  toDOM() {
    return document.createTextNode(String(this.number));
  }
}

const BLU = "var(--blu)";
/** A rule 1 wide down the row, at `x` from one side. */
const rule = (x: string) => `linear-gradient(${BLU}, ${BLU}) ${x} / 1px 100% no-repeat`;
/** The text's own ground over the row's, for `w` from one side: what lies outside the outline. */
const outside = (side: "left" | "right", w: string) =>
  `linear-gradient(var(--s1), var(--s1)) ${side} top / ${w} 100% no-repeat`;
const RIGHT = `${rule("right 8px top")}, ${outside("right", "8px")}`;
const LEFT = `${rule("left 4px top")}, ${outside("left", "4px")}`;

/* The frame's change in place (.vxc-chg): a box 4 from the text's left edge and 8 from its
   right, 1 of the agent's blue, corners of 4; the head 26 on the second surface over a quiet
   line; rows of 18; the sign in the 14 after the numbers; the labels 10.5 in the fourth ink. */
const look = EditorView.theme({
  // The head and the foot reach over the numbers to the box's left edge, 4 from the text's.
  ".cm-studio-trial-head": { position: "relative", zIndex: "201", padding: "2px 8px 0 0", cursor: "default" },
  ".cm-studio-trial-head > div": {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    boxSizing: "border-box",
    height: "27px",
    marginLeft: "calc(4px - var(--studio-trial-numbers, 58px))",
    // As wide as the text's column, not as its longest line, and kept in it when the lines are
    // scrolled sideways: the two buttons stand where the text is seen, never under the game.
    position: "sticky",
    left: "4px",
    width: "var(--studio-trial-view, auto)",
    padding: "0 3px",
    border: `1px solid ${BLU}`,
    borderBottom: "1px solid var(--ln2)",
    borderRadius: "4px 4px 0 0",
    background: "var(--s2)",
    color: "var(--ink3)",
    font: "400 11.5px/16px var(--ui)",
    whiteSpace: "nowrap",
    overflow: "hidden",
  },
  // The agent's name on its colour, as the frame's tag of a hand that is not the person's.
  ".cm-studio-trial-who": {
    height: "18px",
    padding: "0 6px",
    borderRadius: "3px",
    background: "var(--blu)",
    color: "var(--onblu)",
    font: "500 11px/18px var(--ui)",
  },
  ".cm-studio-trial-who[data-tone='ag2']": { background: "var(--ag2)" },
  ".cm-studio-trial-who[data-tone='ag3']": { background: "var(--ag3)" },
  // With no name before them the counts stand where the name would, 3 from the outline.
  ".cm-studio-trial-says": { flex: "1", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis" },
  // The frame's two buttons in a change's head, 20 high: the quiet one, then the ink's fill.
  ".cm-studio-trial-not": {
    flex: "none",
    height: "20px",
    padding: "0 8px",
    border: "1px solid var(--ln)",
    borderRadius: "5px",
    background: "none",
    color: "var(--ink2)",
    font: "400 11.5px/16px var(--ui)",
    cursor: "pointer",
  },
  ".cm-studio-trial-not:hover": { borderColor: "var(--ln3)", color: "var(--ink)" },
  ".cm-studio-trial-not:focus-visible": { outline: "1px solid var(--ink2)", outlineOffset: "1px" },
  ".cm-studio-trial-keep": {
    flex: "none",
    height: "20px",
    padding: "0 8px",
    border: "1px solid var(--ink)",
    borderRadius: "5px",
    background: "var(--ink)",
    color: "var(--s1)",
    font: "500 11.5px/16px var(--ui)",
    cursor: "pointer",
  },
  ".cm-studio-trial-keep:focus-visible": { outline: "1px solid var(--ink2)", outlineOffset: "1px" },
  ".cm-studio-trial-counts": { font: "400 11px/16px var(--mn)", letterSpacing: "-0.01em" },
  ".cm-studio-trial-del": {
    position: "relative",
    height: "18px",
    padding: "0 2px",
    background: `${RIGHT}, var(--s0)`,
    color: "var(--ink4)",
    whiteSpace: "pre",
    overflow: "hidden",
    cursor: "default",
  },
  ".cm-line.cm-studio-trial-add": { position: "relative", background: `${RIGHT}, var(--s2)` },
  ".cm-studio-trial-label": {
    position: "absolute",
    right: "20px",
    top: "0",
    color: "var(--ink4)",
    font: "400 10.5px/18px var(--ui)",
    pointerEvents: "none",
  },
  // The number a line has where one changed: 11 mono in the third ink, 11 before its word.
  ".cm-studio-trial-value": { marginRight: "11px", color: "var(--ink3)", font: "400 11px/18px var(--mn)" },
  // What the agent called the edit: 11.5 in the ink, between its name and the counts.
  ".cm-studio-trial-title": { flex: "none", color: "var(--ink)", font: "500 11.5px/16px var(--ui)" },
  ".cm-studio-trial-foot": {
    position: "sticky",
    left: "4px",
    width: "var(--studio-trial-view, auto)",
    zIndex: "201",
    boxSizing: "border-box",
    height: "3px",
    margin: "0 8px 2px calc(4px - var(--studio-trial-numbers, 58px))",
    border: `1px solid ${BLU}`,
    borderTop: "0",
    borderRadius: "0 0 4px 4px",
  },
  // Beside the rows, the gutter: the box's left edge on the numbers, the sign after them.
  ".cm-gutterElement.cm-studio-trial-g": { position: "relative" },
  // The sign's box of 14 is wider than the fold marks' column it hangs in.
  ".cm-gutter.cm-foldGutter": { overflow: "visible" },
  ".cm-lineNumbers .cm-gutterElement.cm-studio-trial-g-add": { background: `${LEFT}, var(--s2)` },
  ".cm-gutterElement.cm-studio-trial-g-add": { backgroundColor: "var(--s2)" },
  ".cm-lineNumbers .cm-gutterElement.cm-studio-trial-g-del": { background: `${LEFT}, var(--s0)` },
  ".cm-gutterElement.cm-studio-trial-g-del": { backgroundColor: "var(--s0)" },
  ".cm-foldGutter .cm-gutterElement.cm-studio-trial-g-add::after, .cm-foldGutter .cm-gutterElement.cm-studio-trial-g-del::after":
    {
      position: "absolute",
      top: "0",
      // The 14 before the text, which stands 2.5 inside its line, whatever the fold marks' own width.
      right: "-2.5px",
      width: "14px",
      color: "var(--ink3)",
      font: "400 11px/18px var(--mn)",
      textAlign: "center",
      content: '"+"',
    },
  ".cm-foldGutter .cm-gutterElement.cm-studio-trial-g-del::after": { content: '"−"' },
});

/** The places the text differs from the kept one; none when it is not on trial or too far apart. */
function hunksOf(kept: string | null, doc: Text): Hunk[] {
  return kept === null ? [] : placesOf(diffLines(kept, doc.toString()));
}

/** Draws the places of `path`'s change on trial in its text. */
export function trialLines(path: string): Extension {
  const kept = StateField.define<string | null>({
    create: () => null,
    update(text, tr) {
      for (const e of tr.effects) if (e.is(setKept)) return e.value;
      return text;
    },
  });
  const who = StateField.define<string | null>({
    create: () => null,
    update(was, tr) {
      for (const e of tr.effects) if (e.is(setWho)) return e.value;
      return was;
    },
  });
  const hunks = StateField.define<Hunk[]>({
    create: () => [],
    update(was, tr) {
      const changed = tr.docChanged || tr.effects.some((e) => e.is(setKept));
      return changed ? hunksOf(tr.state.field(kept), tr.state.doc) : was;
    },
    provide: (f) => [
      EditorView.decorations.compute([f, who], (state) => {
        const doc = state.doc;
        const marks = [];
        const places = state.field(f);
        const file = onTrial(path);
        for (const hunk of places) {
          // The box stands before the hunk's line; past the last line, after it.
          const past = hunk.at > doc.lines;
          const at = past ? doc.length : doc.line(hunk.at).from;
          const side = past ? 1 : -1;
          const block = (widget: WidgetType, order: number) =>
            Decoration.widget({ widget, block: true, side: side * 10 + order }).range(at);
          marks.push(block(new Head(hunk, file, places.length > 1, state.field(who)), -3));
          // One line for one line, the same but for a single number: each says its number.
          const number =
            hunk.added === 1 && hunk.removed.length === 1 && !past
              ? numberChange(hunk.removed[0]!, doc.line(hunk.at).text)
              : null;
          hunk.removed.forEach((text, i) =>
            marks.push(block(new Taken(text, hunk.was + i, i === hunk.removed.length - 1, number?.before ?? null), -2)),
          );
          if (hunk.added === 0) marks.push(block(new Foot(), -1));
          for (let n = hunk.at; n < hunk.at + hunk.added && n <= doc.lines; n++) {
            const line = doc.line(n);
            marks.push(Decoration.line({ class: "cm-studio-trial-add" }).range(line.from));
            if (n === hunk.at + hunk.added - 1) {
              marks.push(Decoration.widget({ widget: new After(number?.after ?? null), side: 1 }).range(line.to));
              marks.push(Decoration.widget({ widget: new Foot(), block: true, side: 1 }).range(line.to));
            }
          }
        }
        return Decoration.set(marks, true);
      }),
      gutterLineClass.compute([f], (state) => {
        const doc = state.doc;
        const lines = [];
        for (const hunk of state.field(f))
          for (let n = hunk.at; n < hunk.at + hunk.added && n <= doc.lines; n++)
            lines.push(ADDED.range(doc.line(n).from));
        return RangeSet.of(lines, true);
      }),
    ],
  });
  const follow = ViewPlugin.fromClass(
    class {
      private gone = false;
      private asked = 0;
      private readonly stop: () => void;
      constructor(readonly view: EditorView) {
        const trial = useTrial.subscribe((s, was) => {
          if (s.changes !== was.changes) this.refresh();
        });
        const hands = useParty.subscribe(() => this.name());
        const writes = useHandWrites.subscribe(() => this.name());
        const talks = useAgents.subscribe((s, was) => {
          if (s.entries !== was.entries) this.name();
        });
        this.stop = () => (trial(), hands(), writes(), talks());
        this.update();
        this.refresh();
        queueMicrotask(() => this.name());
      }
      /** Whose change the file's is, when the engine says whose hand loaded it again last. */
      name() {
        if (this.gone) return;
        const file = onTrial(path);
        const by =
          file === null
            ? null
            : changeBy(
                file,
                path,
                useParty.getState().hands,
                useHandWrites.getState().writes,
                useAgents.getState().entries,
              );
        const said = by ? JSON.stringify(by) : null;
        if (said !== this.view.state.field(who)) this.view.dispatch({ effects: setWho.of(said) });
      }
      update() {
        // How far the text stands from the editor's left edge: the numbers' column, as wide as its digits;
        // and how wide the box is: the text's column seen, 4 in from its left and 8 from its right.
        this.view.requestMeasure({
          key: this,
          read: (view) => ({
            wide: view.contentDOM.getBoundingClientRect().left - view.scrollDOM.getBoundingClientRect().left,
            seen: view.scrollDOM.clientWidth,
          }),
          write: ({ wide, seen }, view) => {
            view.dom.style.setProperty("--studio-trial-numbers", `${wide + view.scrollDOM.scrollLeft}px`);
            view.dom.style.setProperty("--studio-trial-view", `${Math.max(0, seen - 12)}px`);
          },
        });
      }
      refresh() {
        const mine = ++this.asked;
        const name = onTrial(path);
        void (name === null ? Promise.resolve(null) : trialText(name).catch(() => null)).then((said) => {
          if (this.gone || mine !== this.asked) return;
          // A file that was not there is all put in; one that is not text is not marked.
          const text = said && said.text ? (said.before ?? "") : null;
          if (text !== this.view.state.field(kept)) this.view.dispatch({ effects: setKept.of(text) });
          this.name();
        });
      }
      destroy() {
        this.gone = true;
        this.stop();
      }
    },
  );
  return [
    kept,
    who,
    hunks,
    follow,
    look,
    gutterWidgetClass.of((_view, widget) => (widget instanceof Taken ? TAKEN : null)),
    lineNumberWidgetMarker.of((_view, widget) => (widget instanceof Taken ? new WasNumber(widget.number) : null)),
  ];
}

/** The text of every file says its change on trial. */
export function installTrialLines(): () => void {
  return registerEditorContribution({
    id: "studio.trialLines",
    extensions: (ctx) => (ctx.virtual ? [] : [trialLines(ctx.path)]),
  });
}
