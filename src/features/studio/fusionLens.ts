/**
 * Fusion in a C# script's text: on the line of each class marked `[FusionCompile]`, a mark in the
 * gutter's icon area (compiled, refused, being checked) and above it one row of the engine's word
 * on it (the editor's code lens): "Fusion compiles it · 1 of 2 loops four rows at a time", or the
 * lines it refuses, each of which the check's own problem row explains under its line
 * (codeProblems.ts). "Why one row" opens, under the mark, the inspector's line for each loop of the
 * class; "Compiled code" opens its methods' code in the dock (FusionCode.tsx); "Take the mark off"
 * hands a refused class to .NET everywhere. Nothing is said that the
 * engine did not say (fusion.ts).
 */
import { RangeSet, StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, ViewPlugin, WidgetType, type DecorationSet } from "@codemirror/view";
import { codeLenses, iconAreaSource, type CodeLens } from "@/editor/api";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import type { EngineFusionLoop } from "@/platform/ipc";
import { classState, fusionClasses, type ClassState, type FusionClass } from "./fusion";
import { useFusion } from "./fusionStore";
import { useStudio } from "./store";
import kit from "@/ui/kit/Kit.module.css";
import own from "./Fusion.module.css";

const SVG = "http://www.w3.org/2000/svg";

/** A marked class of the text and where it stands. */
interface Shown {
  cls: FusionClass;
  state: ClassState;
}

/** The kit's mark for a state. */
const MARKS: Record<ClassState["kind"], string> = {
  compiled: "okc",
  clear: "okc",
  refused: "fail",
  checking: "work",
  unknown: "work",
};

function kitIcon(name: string, className: string): SVGSVGElement {
  const icon = document.createElementNS(SVG, "svg");
  icon.setAttribute("class", `${kit.i} ${kit.small} ${className}`);
  icon.setAttribute("viewBox", "0 0 16 16");
  icon.setAttribute("aria-hidden", "true");
  icon.dataset.icon = name;
  const use = document.createElementNS(SVG, "use");
  use.setAttribute("href", `#vi-${name}`);
  icon.appendChild(use);
  return icon;
}

/** The loops of a compiled class, in words: "1 of 2 loops four rows at a time". */
export function loopsSaid(loops: readonly EngineFusionLoop[]): string {
  const wide = loops.filter((l) => l.wide).length;
  if (!loops.length) return tx("no loop over rows");
  if (loops.length === 1) return wide ? tx("its loop four rows at a time") : tx("its loop one row at a time");
  const all = loops.length;
  return tx`${wide} of ${all} loops four rows at a time`;
}

/** What the gutter's mark says when pointed at. */
export function markSaid(state: ClassState): string {
  switch (state.kind) {
    case "compiled":
      return tx`Fusion compiles this class: ${loopsSaid(state.loops)}`;
    case "clear":
      return tx("Nothing in this class is refused; Fusion says its loops once no line of the game is");
    case "refused": {
      const [line, count] = [state.lines[0]! + 1, state.lines.length];
      return count === 1
        ? tx`Fusion refuses line ${line} of this class`
        : tx`Fusion refuses ${count} lines of this class`;
    }
    case "checking":
      return tx("Fusion is checking this class");
    case "unknown":
      return tx("Fusion says once the script compiles");
  }
}

class Mark extends GutterMarker {
  constructor(readonly state: ClassState) {
    super();
  }
  override eq(other: Mark) {
    return other.state.kind === this.state.kind && markSaid(other.state) === markSaid(this.state);
  }
  override toDOM() {
    const box = document.createElement("span");
    box.className = own.mark!;
    box.dataset.fusion = this.state.kind;
    box.title = markSaid(this.state);
    box.setAttribute("aria-label", box.title);
    box.appendChild(kitIcon(MARKS[this.state.kind], own.markIcon!));
    return box;
  }
}

/** Puts the caret on `line` (from 0) and shows it. */
function goTo(view: EditorView, line: number) {
  const at = view.state.doc.line(Math.min(view.state.doc.lines, line + 1)).from;
  view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
  view.focus();
}

/** The edit that takes the mark off the class on `line` (from 0): its own line, or its name in a list. */
export function markOff(state: EditorState, line: number): { from: number; to: number; insert: string } | null {
  const at = state.doc.line(line + 1);
  const only = /^\s*\[\s*(?:Coldwave\.)?FusionCompile(?:Attribute)?(?:\(\s*\))?\s*\]\s*$/.exec(at.text);
  if (only) return { from: at.from, to: Math.min(state.doc.length, at.to + 1), insert: "" };
  const listed =
    /,\s*(?:Coldwave\.)?FusionCompile(?:Attribute)?(?:\(\s*\))?\b|\b(?:Coldwave\.)?FusionCompile(?:Attribute)?(?:\(\s*\))?\s*,\s*/.exec(
      at.text,
    );
  return listed ? { from: at.from + listed.index, to: at.from + listed.index + listed[0].length, insert: "" } : null;
}

async function takeMarkOff(view: EditorView, line: number) {
  const change = markOff(view.state, line);
  if (!change) return;
  view.dispatch({ changes: change, userEvent: "input.fix" });
  await executeAction("file.save");
}

/** The lens row of a class. */
function lensesOf(state: EditorState, shown: Shown, open: boolean, path: string): CodeLens[] {
  const toggle = (view: EditorView) => view.dispatch({ effects: toggled.of(shown.cls.mark) });
  const pos = state.doc.line(shown.cls.mark + 1).from;
  const lens = (title: string, order: number, more: Partial<CodeLens> = {}): CodeLens => ({
    pos,
    title,
    order,
    ...more,
  });
  const s = shown.state;
  switch (s.kind) {
    case "compiled": {
      const narrow = s.loops.filter((l) => !l.wide).length;
      return [
        lens(tx("Fusion compiles it"), 1, { tooltip: markSaid(s) }),
        lens(loopsSaid(s.loops), 2),
        lens(tx("Compiled code"), 4, {
          tooltip: tx("Its WebAssembly and its machine code, method by method, in the dock"),
          run: () => void executeAction("studio.fusion.show", { file: path, class: shown.cls.name }),
        }),
        ...(narrow
          ? [
              lens(open ? tx("Hide the loops") : narrow === 1 ? tx("Why one row") : tx("Why one row, for each"), 3, {
                run: toggle,
              }),
            ]
          : []),
      ];
    }
    case "clear":
      return [
        lens(tx("Fusion takes it"), 1, { tooltip: markSaid(s) }),
        lens(tx("its loops are said once no line of the game is refused"), 2),
      ];
    case "refused": {
      const [first, count] = [s.lines[0]!, s.lines.length];
      const line = first + 1;
      return [
        lens(count === 1 ? tx("Fusion refuses a line of it") : tx`Fusion refuses ${count} lines of it`, 1, {
          tooltip: tx("The game does not compile until the line changes, or the class's mark comes off"),
        }),
        lens(tx`Go to line ${line}`, 2, { run: (v) => goTo(v, first) }),
        lens(tx("Take the mark off"), 3, {
          tooltip: tx("The class then runs under .NET everywhere: here, in a web page and on export"),
          run: (v) => void takeMarkOff(v, shown.cls.mark),
        }),
      ];
    }
    case "checking":
      return [lens(tx("Fusion is checking it"), 1)];
    case "unknown":
      return [lens(tx("Fusion says once the script compiles"), 1)];
  }
}

/** The inspector's line for each loop of a class, under its mark. */
class LoopsWidget extends WidgetType {
  constructor(readonly loops: readonly EngineFusionLoop[]) {
    super();
  }
  override eq(other: LoopsWidget) {
    return JSON.stringify(other.loops) === JSON.stringify(this.loops);
  }
  override toDOM(view: EditorView) {
    const box = document.createElement("div");
    box.className = own.loops!;
    box.setAttribute("role", "note");
    for (const loop of this.loops) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = own.loop!;
      row.dataset.wide = String(loop.wide);
      row.addEventListener("mousedown", (e) => e.preventDefault());
      row.addEventListener("click", () => goTo(view, loop.line));
      const at = document.createElement("span");
      at.className = own.at!;
      at.textContent = `:${loop.line + 1}`;
      const how = document.createElement("span");
      how.className = own.how!;
      how.textContent = loop.wide
        ? loop.byHand
          ? tx("written by hand with vectors, four rows at a time")
          : tx("four rows at a time")
        : tx("one row at a time");
      row.append(at, how);
      if (!loop.wide && loop.why) {
        const why = document.createElement("span");
        why.className = own.why!;
        why.textContent = loop.why.replace(/`/g, "");
        row.appendChild(why);
      }
      box.appendChild(row);
    }
    const said = document.createElement("div");
    said.className = own.said!;
    said.textContent = tx(
      "The engine's inspector, as of the last save. A loop is never made faster by letting its numbers differ.",
    );
    box.appendChild(said);
    // Its height is the text's once laid out: rowHeights.ts has the editor measure it again when
    // it changes, so the lines and their numbers after it stay level.
    return box;
  }
  override ignoreEvent() {
    return true;
  }
}

const redraw = StateEffect.define<null>();
const toggled = StateEffect.define<number>();

/** What the field holds: the classes as shown, and the marks whose loops are open. */
interface Drawn {
  shown: Shown[];
  open: number[];
}

function measure(state: EditorState, path: string): Shown[] {
  const { check } = useStudio.getState();
  const { module, checking } = useFusion.getState();
  const busy = checking.includes(path);
  return fusionClasses(state.doc.toString()).map((cls) => ({ cls, state: classState(cls, path, check, module, busy) }));
}

/** The gutter mark and lens row of each class marked `[FusionCompile]` in the C# script at `path`. */
export function fusionLines(path: string): Extension {
  const field = StateField.define<Drawn>({
    create: (state) => ({ shown: measure(state, path), open: [] }),
    update(was, tr) {
      let open = was.open;
      for (const e of tr.effects)
        if (e.is(toggled)) open = open.includes(e.value) ? open.filter((m) => m !== e.value) : [...open, e.value];
      if (tr.docChanged || tr.effects.some((e) => e.is(redraw))) return { shown: measure(tr.state, path), open };
      return open === was.open ? was : { ...was, open };
    },
  });
  const lenses = codeLenses.compute([field], (state) => {
    const { shown, open } = state.field(field);
    return shown
      .filter((s) => s.cls.mark < state.doc.lines)
      .flatMap((s) => lensesOf(state, s, open.includes(s.cls.mark), path));
  });
  const notes = EditorView.decorations.compute([field], (state): DecorationSet => {
    const { shown, open } = state.field(field);
    const ranges = shown
      .filter((s) => s.state.kind === "compiled" && open.includes(s.cls.mark) && s.cls.mark < state.doc.lines)
      .map((s) => {
        const loops = (s.state as Extract<ClassState, { kind: "compiled" }>).loops;
        const end = state.doc.line(s.cls.mark + 1).to;
        return Decoration.widget({ widget: new LoopsWidget(loops), block: true, side: 2 }).range(end);
      });
    return Decoration.set(ranges, true);
  });
  const marks = iconAreaSource.of({
    order: 40,
    markers: (view) =>
      RangeSet.of(
        view.state
          .field(field)
          .shown.filter((s) => s.cls.mark < view.state.doc.lines)
          .map((s) => new Mark(s.state).range(view.state.doc.line(s.cls.mark + 1).from)),
        true,
      ),
  });
  const follow = ViewPlugin.fromClass(
    class {
      private readonly stops: Array<() => void>;
      constructor(readonly view: EditorView) {
        const again = () => queueMicrotask(() => view.dispatch({ effects: redraw.of(null) }));
        this.stops = [
          useStudio.subscribe((s, was) => {
            if (s.check !== was.check) again();
          }),
          useFusion.subscribe(again),
        ];
        again();
      }
      destroy() {
        this.stops.forEach((stop) => stop());
      }
    },
  );
  return [field, lenses, notes, marks, follow];
}
