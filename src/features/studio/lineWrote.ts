/**
 * What a line last wrote, at its end (code frame 1): beside each line of the script in front that
 * sets a part's field, the value it last wrote to the picked thing, as the engine's record of who
 * writes what says it. The engine answers per field (`blame.value`: the line and the step that
 * wrote a thing's field last, and the value written), not per line, so the editor asks it of each
 * field the script's text sets, for the picked thing, and keeps the answers whose writer is a line
 * of this script that names that field. With no thing picked there is nothing to ask it of: the
 * caret's line, when it sets a field, says so. What a line wrote to the script's `state` or to a
 * local is not said: the engine keeps no record of those per line.
 */
import { type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { create } from "zustand";
import { editorsFor, onEditorEvent } from "@/editor/api";
import { useEditorStatus } from "@/editor/core/controller";
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { fieldUses, writtenFields, wroteByLine, type Wrote } from "./codeAt";
import { peekWhy } from "./codePeek";
import { fieldText, projectFolder, relativeTo } from "./model";
import { useStudio } from "./store";

/** No more often than this are the writes asked again while the game plays. */
const ASK_EVERY_MS = 400;

interface WroteState {
  /** The file (full path) the lines are of, and the thing they wrote to. */
  path: string | null;
  entity: string | null;
  /** The thing's name as the game names it, for the words. */
  thing: string | null;
  lines: ReadonlyMap<number, Wrote[]>;
  /** The text the engine was asked about: an edit since, not yet saved, may have moved the lines it named. */
  text: string | null;
}

export const useWrote = create<WroteState>(() => ({
  path: null,
  entity: null,
  thing: null,
  lines: new Map(),
  text: null,
}));

let asked = 0;

/** Asks the engine again what the lines of the script in front last wrote to the picked thing. */
export async function readWrote(): Promise<void> {
  const mine = ++asked;
  const path = useEditorStatus.getState().status?.path ?? null;
  const { project, phase, selection, entities } = useStudio.getState();
  const name = path && project ? relativeTo(projectFolder(project), path) : null;
  const text = path ? editorsFor(path)[0]?.view.state.doc.toString() : undefined;
  if (!path || !name || !/\.luau$/.test(name) || text === undefined || phase !== "ready" || !selection) {
    useWrote.setState({ path, entity: null, thing: null, lines: new Map(), text: text ?? null });
    return;
  }
  const writers = await Promise.all(
    writtenFields(text).map(async ({ component, field }) => {
      const said = await call(commands.engineBlameValue(selection, component, field, 0)).catch(() => null);
      const w = said?.writer;
      if (!w || w.kind !== "script") return null;
      const value = w.new ?? said.value;
      // The engine names a script as the game does; an absolute name is brought to the game's.
      const file = w.file && w.file.startsWith("/") ? relativeTo(projectFolder(project!), w.file) : w.file;
      if (!value) return null;
      const words = value.kind === "text" ? `"${value.value}"` : fieldText(value);
      return { component, field, file, line: w.line, value: words };
    }),
  );
  if (mine !== asked) return;
  const thing = entities.find((e) => e.id === selection)?.name ?? selection;
  const lines = wroteByLine(
    name,
    text,
    writers.filter((w) => w !== null),
  );
  useWrote.setState({ path, entity: selection, thing, lines, text });
}

class Said extends WidgetType {
  constructor(
    /** The line (from 1) it ends. */
    readonly line: number,
    readonly words: string,
    readonly title: string,
    readonly none: boolean,
  ) {
    super();
  }
  eq(other: Said) {
    return (
      other.line === this.line && other.words === this.words && other.title === this.title && other.none === this.none
    );
  }
  toDOM(view: EditorView) {
    const end = document.createElement("span");
    end.className = this.none ? "cm-studio-wrote cm-studio-wrote-none" : "cm-studio-wrote";
    const words = document.createElement("span");
    words.className = "cm-studio-wrote-value";
    words.textContent = this.words;
    words.title = this.title;
    end.append(words);
    if (this.none) return end;
    // The frame's quiet "Why?" after the value: the peek under this line, of the field it sets.
    const why = document.createElement("button");
    why.type = "button";
    why.className = "cm-studio-wrote-why";
    why.textContent = tx("Why?");
    why.addEventListener("mousedown", (e) => e.preventDefault());
    why.addEventListener("click", () => {
      if (this.line > view.state.doc.lines) return;
      const line = view.state.doc.line(this.line);
      const set = fieldUses(line.text).find((u) => u.write);
      view.dispatch({ selection: { anchor: line.from + (set?.from ?? 0) } });
      view.focus();
      void peekWhy();
    });
    end.append(why);
    return end;
  }
  ignoreEvent() {
    return true;
  }
}

/** What a line wrote, as its end says it: the value (several, in the order the line names them). */
const valueWords = (wrote: readonly Wrote[]) => wrote.map((w) => w.value.replace(/^-/, "−")).join(" · ");

function marksOf(view: EditorView, path: string): DecorationSet {
  const { path: of, entity, thing, lines, text } = useWrote.getState();
  const doc = view.state.doc;
  const marks: Range<Decoration>[] = [];
  const at = (n: number, widget: Said) => {
    const line = doc.line(n);
    marks.push(Decoration.line({ class: "cm-studio-wrote-line" }).range(line.from));
    marks.push(Decoration.widget({ widget, side: 1 }).range(line.to));
  };
  if (of === path && entity !== null) {
    if (text === null || doc.length !== text.length || doc.toString() !== text) return Decoration.none;
    for (const [n, wrote] of lines) {
      if (n > doc.lines) continue;
      const title = tx`What this line last wrote to ${thing ?? entity}, as the engine says`;
      const fields = wrote.map((w) => w.field).join(", ");
      at(n, new Said(n, valueWords(wrote), `${title} (${fields})`, false));
    }
  } else if (of === path && useStudio.getState().phase === "ready") {
    // No thing to ask about: the caret's line, when it writes a field, says what would show here.
    const line = doc.lineAt(view.state.selection.main.head);
    if (fieldUses(line.text).some((u) => u.write)) {
      const words = tx("pick a thing to see what this line wrote to it");
      const title = tx("The engine says what a line wrote per thing: pick one in the game");
      at(line.number, new Said(line.number, words, title, true));
    }
  }
  return Decoration.set(marks, true);
}

const look = EditorView.theme({
  // At the line's right end, as the frame sets it: the value 11 in the code face in the third ink,
  // then a quiet "Why?" in the fourth; 12 from the text column's right edge.
  ".cm-line.cm-studio-wrote-line": { position: "relative" },
  ".cm-studio-wrote": {
    position: "absolute",
    right: "12px",
    top: "0",
    display: "inline-flex",
    gap: "12px",
    alignItems: "baseline",
    paddingLeft: "12px",
    color: "var(--ink3)",
    font: "400 11px/18px var(--mn)",
    whiteSpace: "pre",
  },
  ".cm-studio-wrote-why": {
    padding: "0",
    border: "0",
    background: "none",
    color: "var(--ink4)",
    font: "400 11px/18px var(--ui)",
    cursor: "pointer",
  },
  ".cm-studio-wrote-why:hover": { color: "var(--ink)", textDecoration: "underline" },
  ".cm-studio-wrote-why:focus-visible": { outline: "1px solid var(--ink2)", outlineOffset: "1px" },
  ".cm-studio-wrote-none": { color: "var(--ink4)", font: "italic 400 11px/18px var(--ui)" },
});

/** The ends of `path`'s lines say what they last wrote. */
export function lineWrote(path: string): Extension {
  return [
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        private readonly stop: () => void;
        constructor(readonly view: EditorView) {
          this.decorations = marksOf(view, path);
          this.stop = useWrote.subscribe(() => queueMicrotask(() => view.dispatch({})));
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

/** Asks again when the game, the pick or the script in front changes: at most every 400 ms while it plays. */
export function installLineWrote(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last = 0;
  const soon = () => {
    if (timer !== null) return;
    const wait = Math.max(0, last + ASK_EVERY_MS - Date.now());
    timer = setTimeout(() => {
      timer = null;
      last = Date.now();
      void readWrote();
    }, wait);
  };
  const offStudio = useStudio.subscribe((s, was) => {
    if (s.seeking) return;
    if (
      s.selection !== was.selection ||
      s.step !== was.step ||
      s.phase !== was.phase ||
      s.reloads !== was.reloads ||
      s.seeking !== was.seeking
    )
      soon();
  });
  const offStatus = useEditorStatus.subscribe((s, was) => {
    if (s.status?.path !== was.status?.path) soon();
  });
  const offSaved = onEditorEvent((e) => {
    if (e.type === "docSaved" || e.type === "docOpened") soon();
  });
  soon();
  return () => {
    offStudio();
    offStatus();
    offSaved();
    if (timer !== null) clearTimeout(timer);
    asked++;
  };
}
