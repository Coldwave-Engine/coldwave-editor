/**
 * Each line's script work, in the gutter of the script in front (code frame 1): a bar left of
 * the line's number as long as the work the line did a step, over the second of steps up to the
 * one the game stands at, the line with the most in the caution's hue, and on the number its
 * words. The engine's profiler samples the scripts' stacks by count of work (`profile.flame`:
 * every 1,024 loop turns and calls, the same on every machine and every run), so the bars are
 * the game's own and do not move with the machine. An engine from before `profile.flame` draws
 * none.
 */
import { RangeSetBuilder, StateEffect, StateField, type Extension } from "@codemirror/state";
import { EditorView, GutterMarker, ViewPlugin, gutterLineClass } from "@codemirror/view";
import { create } from "zustand";
import { onEditorEvent } from "@/editor/api";
import { useEditorStatus } from "@/editor/core/controller";
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { projectFolder, relativeTo } from "./model";
import { useStudio } from "./store";

/** How many steps the bars are of: the second up to the step the game stands at. */
export const STRETCH = 60;
/** No more often than this is the engine asked again while the game plays. */
const ASK_EVERY_MS = 500;
/** A bar's longest, in eighths: its class is `cm-studio-work-1` to `-8`. */
const EIGHTHS = 8;

interface FlameNode {
  name: string;
  own: number;
  lines?: { at: string; own: number }[];
}

/** Each line's work a step of the script `file`, from the engine's work tree: `lines` where it gives them, else the node's own. */
export function workByLine(nodes: readonly FlameNode[], file: string): Map<number, number> {
  const out = new Map<number, number>();
  const add = (at: string, units: number) => {
    const colon = at.lastIndexOf(":");
    if (colon < 0 || at.slice(0, colon) !== file || units <= 0) return;
    const line = Number(at.slice(colon + 1));
    out.set(line, (out.get(line) ?? 0) + units);
  };
  for (const node of nodes) {
    if (node.lines?.length) for (const line of node.lines) add(line.at, line.own);
    else add(node.name, node.own);
  }
  return out;
}

interface WorkState {
  /** The file (full path) the work is of, and the stretch of steps. */
  path: string | null;
  from: number;
  to: number;
  lines: ReadonlyMap<number, number>;
  /** The engine does not answer `profile.flame`. */
  older: boolean;
}

export const useLineWork = create<WorkState>(() => ({ path: null, from: 0, to: 0, lines: new Map(), older: false }));

let asked = 0;

/** Asks the engine again what each line of the script in front did a step over the last second. */
export async function readLineWork(): Promise<void> {
  const mine = ++asked;
  const path = useEditorStatus.getState().status?.path ?? null;
  const { project, phase, step } = useStudio.getState();
  const file = path && project ? relativeTo(projectFolder(project), path) : null;
  if (!path || !file || !/\.luau$/.test(file) || phase !== "ready" || useLineWork.getState().older || step < 1) {
    if (useLineWork.getState().lines.size) useLineWork.setState({ path, lines: new Map() });
    return;
  }
  const from = Math.max(1, step - STRETCH + 1);
  let said: { from: number; to: number; work?: FlameNode[] };
  try {
    said = JSON.parse(await call(commands.engineRead("profile.flame", JSON.stringify({ from, to: step, nodes: 200 }))));
  } catch (e) {
    if (/E0412|unknown|not allowed/i.test(e instanceof Error ? e.message : String(e)))
      useLineWork.setState({ older: true });
    return;
  }
  if (mine !== asked) return;
  useLineWork.setState({ path, from: said.from, to: said.to, lines: workByLine(said.work ?? [], file) });
}

const redraw = StateEffect.define<null>();

class Bar extends GutterMarker {
  override elementClass: string;
  constructor(
    readonly eighths: number,
    readonly hot: boolean,
  ) {
    super();
    this.elementClass = `cm-studio-work cm-studio-work-${eighths}${hot ? " cm-studio-work-hot" : ""}`;
  }
  eq(other: Bar) {
    return other.eighths === this.eighths && other.hot === this.hot;
  }
}

/** The words on a line's number: its work, and its share of the script's. */
export function workWords(line: number, units: number, total: number, file: string, from: number, to: number): string {
  const share = total > 0 ? Math.round((100 * units) / total) : 0;
  return tx`Line ${line}: ${Math.round(units)} units of script work a step over steps ${from} to ${to}, ${share}% of ${file}'s`;
}

function bars(path: string) {
  return StateField.define({
    create: () => new RangeSetBuilder<GutterMarker>().finish(),
    update(was, tr) {
      if (!tr.effects.some((e) => e.is(redraw))) return tr.docChanged ? was.map(tr.changes) : was;
      const { path: of, lines } = useLineWork.getState();
      const builder = new RangeSetBuilder<GutterMarker>();
      if (of !== path || !lines.size) return builder.finish();
      const most = Math.max(...lines.values());
      for (const n of [...lines.keys()].sort((a, b) => a - b)) {
        if (n > tr.state.doc.lines) continue;
        const units = lines.get(n)!;
        const eighths = Math.max(1, Math.round((EIGHTHS * units) / most));
        const at = tr.state.doc.line(n).from;
        builder.add(at, at, new Bar(eighths, units === most));
      }
      return builder.finish();
    },
    provide: (f) => gutterLineClass.from(f),
  });
}

/** The words go on the numbers' title, where the bars are drawn: a gutter's class has no words of its own. */
function titles(view: EditorView, path: string) {
  const { path: of, lines, from, to } = useLineWork.getState();
  const file = relativeTo(projectFolder(useStudio.getState().project ?? path), path) ?? path;
  const total = [...lines.values()].reduce((a, b) => a + b, 0);
  for (const el of view.dom.querySelectorAll<HTMLElement>(".cm-lineNumbers .cm-gutterElement")) {
    const n = Number(el.textContent);
    const units = of === path ? lines.get(n) : undefined;
    if (units) el.title = workWords(n, units, total, file, from, to);
    else el.removeAttribute("title");
  }
}

const look = EditorView.theme({
  ".cm-lineNumbers .cm-studio-work": { position: "relative" },
  // The bar: 4 high, at the gutter's left, in the hue of a measure; the line with the most in the caution's.
  ".cm-lineNumbers .cm-studio-work::before": {
    content: '""',
    position: "absolute",
    left: "6px",
    top: "calc(50% - 2px)",
    height: "4px",
    borderRadius: "2px",
    background: "var(--tel)",
    opacity: "0.75",
  },
  ".cm-lineNumbers .cm-studio-work-hot::before": { background: "var(--amb)", opacity: "1" },
  ...Object.fromEntries(
    Array.from({ length: EIGHTHS }, (_, i) => [
      `.cm-lineNumbers .cm-studio-work-${i + 1}::before`,
      { width: `${Math.round(((i + 1) * 18) / EIGHTHS)}px` },
    ]),
  ),
});

/** The work bars of the script at `path`. */
export function lineWork(path: string): Extension {
  const field = bars(path);
  const follow = ViewPlugin.fromClass(
    class {
      private readonly stop: () => void;
      constructor(readonly view: EditorView) {
        const draw = () =>
          queueMicrotask(() => {
            view.dispatch({ effects: redraw.of(null) });
            view.requestMeasure({ read: () => null, write: () => titles(view, path) });
          });
        this.stop = useLineWork.subscribe((s, was) => {
          if (s.lines !== was.lines || s.path !== was.path) draw();
        });
        draw();
      }
      update() {
        this.view.requestMeasure({ read: () => null, write: () => titles(this.view, path) });
      }
      destroy() {
        this.stop();
      }
    },
  );
  return [field, follow, look];
}

/** Asks again when the step, the game or the script in front changes: at most every half second while it plays. */
export function installLineWork(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last = 0;
  const soon = () => {
    if (timer !== null) return;
    timer = setTimeout(
      () => {
        timer = null;
        last = Date.now();
        void readLineWork();
      },
      Math.max(0, last + ASK_EVERY_MS - Date.now()),
    );
  };
  const offStudio = useStudio.subscribe((s, was) => {
    if (s.seeking) return;
    if (s.step !== was.step || s.phase !== was.phase || s.reloads !== was.reloads) soon();
    // Another game or another engine may answer what this one did not.
    if (s.project !== was.project || s.engine !== was.engine) useLineWork.setState({ older: false });
  });
  const offStatus = useEditorStatus.subscribe((s, was) => {
    if (s.status?.path !== was.status?.path) soon();
  });
  const offOpen = onEditorEvent((e) => {
    if (e.type === "docSaved" || e.type === "docOpened") soon();
  });
  soon();
  return () => {
    offStudio();
    offStatus();
    offOpen();
    if (timer !== null) clearTimeout(timer);
    asked++;
    useLineWork.setState({ path: null, lines: new Map() });
  };
}
