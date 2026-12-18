/**
 * Why? as a peek under the line (code frame 1, ⌥W): the answer to "why is this what it is?"
 * hung under the caret's line in the text, the game beside it untouched. Of a tuning number, the
 * answer the game's card gives (where the project file writes it, whether it was set while the
 * game ran, each line that reads it); of a part's field a line reads or writes, the Why? answer
 * for the picked thing (who wrote it last, from which line and step). Where there is nothing to
 * ask, or no thing to ask it of, the peek says so in one line. Esc, Close, or ⌥W again on the
 * same line shut it.
 */
import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType } from "@codemirror/view";
import { createRoot, type Root } from "react-dom/client";
import { useEffect } from "react";
import { create } from "zustand";
import { activeEditor } from "@/editor/api";
import { tx, useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import { tuningLines, whyAt, type WhyAsk } from "./codeAt";
import { closeWhyTuning, useGame, whyTuning } from "./gameSaid";
import { TuningWhy } from "./GameTuning";
import { useStudio } from "./store";
import { useTuning } from "./tuning";
import { closeWhy, useWhy, whyValue } from "./why";
import { ValuePeek } from "./CodePeekValue";
import { projectFolder, relativeTo } from "./model";
import own from "./CodePeek.module.css";

interface Peek {
  /** The file's full path, and the line (from 1) the peek hangs under. */
  path: string;
  line: number;
  ask: WhyAsk;
  /** Why nothing can be asked here; null when the answer is the engine's. */
  reason: string | null;
}

export const usePeek = create<{ peek: Peek | null }>(() => ({ peek: null }));

/** Shuts the peek and lets its question go. */
export function closePeek(): void {
  const { peek } = usePeek.getState();
  if (!peek) return;
  usePeek.setState({ peek: null });
  if (peek.ask.kind === "tuning" && !peek.reason) closeWhyTuning();
  if (peek.ask.kind === "value" && !peek.reason) closeWhy();
}

/** ⌥W: Why? on what the caret is on, under its line; on the line the peek is under, it shuts. */
export async function peekWhy(): Promise<void> {
  const handle = activeEditor();
  if (!handle) return;
  const { state } = handle.view;
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  const path = handle.ctx.path;
  const was = usePeek.getState().peek;
  closePeek();
  if (was && was.path === path && was.line === line.number) return;
  const { project, selection } = useStudio.getState();
  const tuning = path === project ? (tuningLines(state.doc.toString()).get(line.number) ?? null) : null;
  const ask = whyAt(line.text, head - line.from, tuning);
  let reason: string | null = null;
  if (ask.kind === "tuning" && !useTuning.getState().values?.some((t) => t.name === ask.name))
    reason = tx`The game has no tuning number named ${ask.name}`;
  if (ask.kind === "value" && !selection)
    reason = tx`Pick a thing in the game to ask why its ${ask.component}.${ask.field} is what it is`;
  if (ask.kind === "nothing")
    reason = tx(
      "Nothing here the game can say why of: put the caret on tuning.NAME, or on a part's field a line gets or sets",
    );
  usePeek.setState({ peek: { path, line: line.number, ask, reason } });
  if (reason) return;
  if (ask.kind === "tuning") await whyTuning(ask.name);
  if (ask.kind === "value") await whyValue(ask.component, ask.field);
}

/** The peek's words: the engine's answer, or why there is none. */
function PeekCard() {
  const tx = useTx();
  const peek = usePeek((s) => s.peek);
  const tuned = useTuning((s) =>
    peek?.ask.kind === "tuning" ? s.values?.find((t) => t.name === (peek.ask as { name: string }).name) : undefined,
  );
  const open = peek !== null;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closePeek();
    };
    // Before the workbench's own keys, which take Escape for the editor.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);
  const project = useStudio((s) => s.project);
  if (!peek) return null;
  const file = project ? relativeTo(projectFolder(project), peek.path) : null;
  const kind = peek.reason ? "nothing" : peek.ask.kind;
  return (
    <div className={own.peek} data-testid="studio-code-peek" data-peek={kind}>
      {peek.reason ? (
        <div className={own.reason} role="note">
          <span>{peek.reason}</span>
          <button
            type="button"
            className={own.close}
            aria-label={tx("Close")}
            title={tx("Close  Esc")}
            onClick={closePeek}
          >
            <Icon name="x" />
          </button>
        </div>
      ) : peek.ask.kind === "tuning" && tuned ? (
        <TuningWhy tuned={tuned} />
      ) : (
        <ValuePeek file={file} line={peek.line} close={closePeek} />
      )}
    </div>
  );
}

class PeekWidget extends WidgetType {
  private root: Root | null = null;
  eq() {
    return true;
  }
  toDOM() {
    const host = document.createElement("div");
    host.className = "cm-studio-peek";
    this.root = createRoot(host);
    this.root.render(<PeekCard />);
    return host;
  }
  destroy() {
    const root = this.root;
    // Not while the editor that holds it is itself being drawn.
    if (root) queueMicrotask(() => root.unmount());
    this.root = null;
  }
  ignoreEvent() {
    return true;
  }
}

const setLine = StateEffect.define<number | null>();

/** The peek of `path`'s text, under the line the store names. */
export function peekLine(path: string): Extension {
  const line = StateField.define<number | null>({
    create: () => null,
    update(was, tr) {
      for (const e of tr.effects) if (e.is(setLine)) return e.value;
      return was;
    },
    provide: (f) =>
      EditorView.decorations.compute([f, "doc"], (state) => {
        const at = state.field(f);
        if (at === null || at > state.doc.lines) return Decoration.none;
        return Decoration.set([
          Decoration.widget({ widget: new PeekWidget(), block: true, side: 1 }).range(state.doc.line(at).to),
        ]);
      }),
  });
  const follow = ViewPlugin.fromClass(
    class {
      private readonly stop: () => void;
      constructor(readonly view: EditorView) {
        const mine = (peek: Peek | null) => (peek && peek.path === path ? peek.line : null);
        this.stop = usePeek.subscribe((s) => {
          const at = mine(s.peek);
          if (at !== view.state.field(line))
            queueMicrotask(() => view.dispatch({ effects: setLine.of(mine(usePeek.getState().peek)) }));
        });
        const at = mine(usePeek.getState().peek);
        if (at !== null) queueMicrotask(() => view.dispatch({ effects: setLine.of(at) }));
      }
      destroy() {
        this.stop();
      }
    },
  );
  return [line, follow];
}

/** The peek goes when its answer is shut elsewhere (the card's Close, another thing picked). */
export function installPeek(): () => void {
  const offWhy = useWhy.subscribe((s, was) => {
    const { peek } = usePeek.getState();
    if (peek?.ask.kind === "value" && !peek.reason && was.ask && !s.ask) usePeek.setState({ peek: null });
  });
  const offGame = useGame.subscribe((s, was) => {
    const { peek } = usePeek.getState();
    if (peek?.ask.kind === "tuning" && !peek.reason && was.why && !s.why) usePeek.setState({ peek: null });
  });
  return () => {
    offWhy();
    offGame();
    usePeek.setState({ peek: null });
  };
}
