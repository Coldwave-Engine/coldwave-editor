/**
 * The two code views of the dock's Fusion panel (FusionCode.tsx), each a read-only editor view in
 * the editor's own look (`codePreviewExtensions`): selectable, copyable, drawn only where it is
 * scrolled to however long it is. The script, with the picked method's lines banded and, under
 * each line of a loop of it, what the engine's inspector says of that loop; a click on a line of
 * another method picks that one. And the method's listing, WebAssembly text in the editor's
 * grammar for it or machine code in a small one of ours (fusionListing.ts), with Find (⌘F).
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Compartment, EditorState, RangeSetBuilder, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { LanguageSupport } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { codePreviewExtensions } from "@/editor/api";
import { findExtension } from "@/editor/core/cm/find";
import { FindPanel, searchAgain, seedFind, type FindTarget } from "@/editor/core/view/FindBar";
import { tx } from "@/platform/i18n";
import type { EngineFusionLoop } from "@/platform/ipc";
import { registerKeyClaim } from "@/platform/keymap";
import type { Lines } from "./fusionMethods";
import { machineListing } from "./fusionListing";
import own from "./FusionCode.module.css";

/** A read-only editor view of `text`, in the look of a file named `path`, with `extra` beside it. */
function useCodeView(path: string, text: string, extra: Extension) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const slot = useMemo(() => new Compartment(), []);
  const [gen, setGen] = useState(0);
  useEffect(() => {
    const parent = host.current;
    if (!parent) return;
    let alive = true;
    void codePreviewExtensions(path).then((look) => {
      if (!alive) return;
      view.current = new EditorView({
        parent,
        state: EditorState.create({ doc: text, extensions: [look, slot.of(extra)] }),
      });
      setGen((g) => g + 1);
    });
    return () => {
      alive = false;
      view.current?.destroy();
      view.current = null;
    };
    // The text and its marks are given to the view below as they change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);
  useEffect(() => {
    const v = view.current;
    if (!v || v.state.doc.toString() === text) return;
    v.dispatch({
      changes: { from: 0, to: v.state.doc.length, insert: text },
      selection: { anchor: 0 },
      effects: EditorView.scrollIntoView(0),
    });
  }, [text, gen]);
  useEffect(() => {
    view.current?.dispatch({ effects: slot.reconfigure(extra) });
  }, [extra, slot, gen]);
  return { host, view, gen };
}

const band = Decoration.line({ class: own.band });

/** What the inspector says of one loop, under its line. */
class LoopRow extends WidgetType {
  constructor(readonly loop: EngineFusionLoop) {
    super();
  }
  override eq(other: LoopRow) {
    return JSON.stringify(other.loop) === JSON.stringify(this.loop);
  }
  override toDOM() {
    const row = document.createElement("div");
    row.className = own.loopRow!;
    row.dataset.wide = String(this.loop.wide);
    row.dataset.fusionLoop = String(this.loop.line + 1);
    const how = document.createElement("span");
    how.className = own.loopHow!;
    how.textContent = this.loop.wide
      ? this.loop.byHand
        ? tx("written by hand with vectors, four rows at a time")
        : tx("four rows at a time")
      : tx("one row at a time");
    row.appendChild(how);
    if (!this.loop.wide && this.loop.why) {
      const why = document.createElement("span");
      why.className = own.loopWhy!;
      why.textContent = this.loop.why.replace(/`/g, "");
      why.title = why.textContent;
      row.appendChild(why);
    }
    return row;
  }
  override ignoreEvent() {
    return false;
  }
}

/** The script beside the listing: the method's lines banded, its loops said under their lines. */
export function SourceView({
  file,
  text,
  lines,
  loops,
  onLine,
}: {
  file: string;
  text: string;
  lines: readonly Lines[];
  loops: readonly EngineFusionLoop[];
  onLine: (line: number) => void;
}) {
  const extra = useMemo<Extension>(() => {
    const marks = (state: EditorState): DecorationSet => {
      const doc = state.doc;
      const banded = new Set<number>();
      for (const l of lines) for (let n = l.from; n <= l.to && n < doc.lines; n++) banded.add(n);
      const out = new RangeSetBuilder<Decoration>();
      const rows = new Map<number, EngineFusionLoop[]>();
      for (const loop of loops) if (loop.line < doc.lines) rows.set(loop.line, [...(rows.get(loop.line) ?? []), loop]);
      for (let n = 0; n < doc.lines; n++) {
        const line = doc.line(n + 1);
        if (banded.has(n)) out.add(line.from, line.from, band);
        for (const loop of rows.get(n) ?? [])
          out.add(line.to, line.to, Decoration.widget({ widget: new LoopRow(loop), block: true, side: 1 }));
      }
      return out.finish();
    };
    const field = StateField.define<DecorationSet>({
      create: marks,
      update: (was, tr) => (tr.docChanged ? marks(tr.state) : was),
      provide: (f) => EditorView.decorations.from(f),
    });
    return [
      field,
      EditorView.domEventHandlers({
        click(e, view) {
          if (!view.state.selection.main.empty) return false;
          const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
          if (pos === null) return false;
          onLine(view.state.doc.lineAt(pos).number - 1);
          return false;
        },
      }),
      EditorView.contentAttributes.of({ "aria-label": tx`The C# of ${file.split("/").pop() ?? file}` }),
    ];
  }, [lines, loops, file, onLine]);
  const { host, view, gen } = useCodeView(file, text, extra);
  // The method's first line, a few lines down from the top, each time another is picked.
  const first = lines.length ? Math.min(...lines.map((l) => l.from)) : null;
  useEffect(() => {
    const v = view.current;
    if (!v || first === null || first >= v.state.doc.lines) return;
    v.dispatch({ effects: EditorView.scrollIntoView(v.state.doc.line(first + 1).from, { y: "start", yMargin: 44 }) });
  }, [first, gen, view, text]);
  return <div ref={host} className={own.code} data-fusion-source="" />;
}

/** The editor's grammar for WebAssembly text, loaded once when a listing first needs it. */
let wasmText: Promise<LanguageSupport | null> | null = null;
function wasmGrammar(): Promise<LanguageSupport | null> {
  wasmText ??= languages.find((l) => l.name === "WebAssembly")?.load() ?? Promise.resolve(null);
  return wasmText.catch(() => null);
}

/** One method's listing: WebAssembly text, or machine code, with Find. */
export function ListingView({ kind, text, label }: { kind: "wasm" | "machine"; text: string; label: string }) {
  const root = useRef<HTMLDivElement>(null);
  const findId = useId();
  const findOpen = useRef(false);
  const watchers = useRef(new Set<(u: { docChanged: boolean; selectionSet: boolean }) => void>());
  const [find, setFind] = useState<{ seq: number } | null>(null);
  const [wasm, setWasm] = useState<LanguageSupport | null>(null);
  useEffect(() => {
    if (kind !== "wasm") return;
    let alive = true;
    void wasmGrammar().then((support) => alive && setWasm(support));
    return () => {
      alive = false;
    };
  }, [kind]);
  const extra = useMemo<Extension>(
    () => [
      kind === "machine" ? new LanguageSupport(machineListing) : (wasm ?? []),
      findExtension(),
      EditorView.contentAttributes.of({ "aria-label": label }),
      EditorView.updateListener.of((u) => {
        if (u.docChanged || u.selectionSet) watchers.current.forEach((fn) => fn(u));
      }),
    ],
    [kind, label, wasm],
  );
  // In the editor's look of a plain text file; the grammar is the one above.
  const { host, view, gen } = useCodeView("method.txt", text, extra);
  const target = useMemo<FindTarget>(
    () => ({
      id: `fusionListing:${findId}`,
      view: () => view.current,
      watch(fn) {
        watchers.current.add(fn);
        return () => void watchers.current.delete(fn);
      },
      isOpen: () => findOpen.current,
    }),
    [findId, view],
  );
  const open = () => {
    if (!view.current) return;
    findOpen.current = true;
    seedFind(target, false);
    setFind((f) => ({ seq: (f?.seq ?? 0) + 1 }));
  };
  const close = () => {
    findOpen.current = false;
    setFind(null);
    view.current?.focus();
  };
  useEffect(
    () =>
      registerKeyClaim((e, stroke) => {
        if (!root.current?.contains(e.target as Node) || !view.current) return false;
        if (stroke === "Meta+F" || stroke === "Ctrl+F") {
          e.preventDefault();
          open();
          return true;
        }
        if (stroke === "F3" || stroke === "Meta+G") {
          e.preventDefault();
          if (!searchAgain(target, true)) open();
          return true;
        }
        if (stroke === "Escape" && findOpen.current) {
          e.preventDefault();
          close();
          return true;
        }
        return false;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [target],
  );
  return (
    <div ref={root} className={own.listing} data-fusion-listing={kind}>
      {find && <FindPanel target={target} version={gen} replace={false} seq={find.seq} onClose={close} />}
      <div ref={host} className={own.code} />
    </div>
  );
}
