/**
 * A number written in a script, scrubbed with ⌥ and a drag (code frame 1): the number in the
 * text moves a notch every few pixels, and the running game takes the script as it is now on
 * the step it stands at (`script.reload`: the world and `state` are kept), so a `local` set from
 * it at the script's top level, or a number in `step`, plays at once at the new value. The file
 * is not written: it is changed like any edit, ⌘Z takes it back, and saving keeps it. A tuning
 * number (`tuning.speed`) scrubs as the game's, through `codeTuning.ts`, which comes first.
 */
import { Prec, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { call, commands } from "@/platform/ipc";
import { placeAt } from "./luauAssist";
import { projectFolder, relativeTo } from "./model";
import { useStudio } from "./store";

/** A drag moves the number one notch every this many pixels, as a tuning number's does. */
const NOTCH_PX = 4;
/** The game is handed the script no more often than this while the number moves. */
const RELOAD_EVERY_MS = 80;

const NUMBER = /\d[\d_]*(?:\.\d+)?/g;

/** The number written at `pos` of `text`: where it is, and its value's step (1, or 0.1 for `0.5`). */
export function numberAt(text: string, pos: number): { from: number; to: number; value: number; step: number } | null {
  const line = text.lastIndexOf("\n", pos - 1) + 1;
  const end = text.indexOf("\n", pos);
  const row = text.slice(line, end < 0 ? undefined : end);
  for (const m of row.matchAll(NUMBER)) {
    const from = line + m.index;
    const to = from + m[0].length;
    if (pos < from || pos > to) continue;
    // A digit inside a name (`x2`) or after a `.` is no number to scrub.
    if (/[\w.]/.test(text[from - 1] ?? "")) continue;
    const place = placeAt(text, from);
    if (place.comment || place.text) return null;
    const written = m[0].replace(/_/g, "");
    const decimals = written.includes(".") ? written.split(".")[1]!.length : 0;
    return { from, to, value: Number(written), step: 10 ** -decimals };
  }
  return null;
}

/** `value` written with as many decimals as `step` has. */
export function written(value: number, step: number): string {
  const decimals = step < 1 ? Math.round(-Math.log10(step)) : 0;
  return value.toFixed(decimals);
}

function scrub(
  view: EditorView,
  path: string,
  at: { from: number; to: number; value: number; step: number },
  x: number,
) {
  const { project } = useStudio.getState();
  const name = project ? relativeTo(projectFolder(project), path) : null;
  let to = at.to;
  let notches = 0;
  let sent = 0;
  let waiting: ReturnType<typeof setTimeout> | null = null;
  const reload = () => {
    waiting = null;
    sent = Date.now();
    if (name && useStudio.getState().phase === "ready")
      void call(commands.engineReload(name, view.state.doc.toString())).catch(() => {});
  };
  const cursor = document.body.style.cursor;
  document.body.style.cursor = "ew-resize";
  const onMove = (e: MouseEvent) => {
    const now = Math.round((e.clientX - x) / NOTCH_PX);
    if (now === notches) return;
    notches = now;
    // The sign is the text's own (`-FASTEST`, `x - 1`): the number goes no lower than 0.
    const text = written(Math.max(0, at.value + notches * at.step), at.step);
    view.dispatch({
      changes: { from: at.from, to, insert: text },
      selection: { anchor: at.from + text.length },
      userEvent: "input.scrub",
    });
    to = at.from + text.length;
    if (waiting === null) waiting = setTimeout(reload, Math.max(0, sent + RELOAD_EVERY_MS - Date.now()));
  };
  const onUp = () => {
    window.removeEventListener("mousemove", onMove, true);
    window.removeEventListener("mouseup", onUp, true);
    document.body.style.cursor = cursor;
    if (waiting !== null) clearTimeout(waiting);
    if (notches !== 0) reload();
  };
  window.addEventListener("mousemove", onMove, true);
  window.addEventListener("mouseup", onUp, true);
}

/** ⌥ and a drag on a number of the script at `path`. */
export function numberScrub(path: string): Extension {
  return [
    // After a tuning number's own press, before the editor's, which with ⌥ starts a block selection.
    Prec.high(
      EditorView.domEventHandlers({
        mousedown(e, view) {
          if (e.button !== 0 || !e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return false;
          const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
          const at = pos === null ? null : numberAt(view.state.doc.toString(), pos);
          if (!at) return false;
          e.preventDefault();
          scrub(view, path, at, e.clientX);
          return true;
        },
      }),
    ),
  ];
}
