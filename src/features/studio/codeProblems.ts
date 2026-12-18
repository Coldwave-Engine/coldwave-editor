/**
 * What the engine's check finds in a file, under its line in the text (code frame 1): the caution
 * or the error, what the check says in its first sentence and, under it, the rest of what it says
 * cut to a line, and at the right the check's code and the fix its message names, as a button.
 * ⌥↵ on the line offers the same fix. "Ask the agent" hands the same problem to the agent instead. The words are the engine's (`game.check`); the editor's
 * underline and the Problems window are fed by `problems.ts` as before.
 */
import { EditorState, RangeSetBuilder, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet } from "@codemirror/view";
import { editorsFor, quickFixProviders, type ContributedIntention } from "@/editor/api";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { call, commands, type EngineProblem } from "@/platform/ipc";
import { fixChanges, fixOf, type CheckFix, type TextChange } from "./checkFixes";
import { said } from "./problems";
import { refusalOf } from "./fusion";
import { useStudio } from "./store";
import kit from "@/ui/kit/Kit.module.css";
import own from "./CodeProblems.module.css";

const SVG = "http://www.w3.org/2000/svg";

/** The problems the last check found in the file at `path`, by their line from 1. */
export function problemsOf(path: string): Map<number, EngineProblem[]> {
  const { check, project } = useStudio.getState();
  const out = new Map<number, EngineProblem[]>();
  for (const problem of check) {
    if ((problem.file ?? project) !== path) continue;
    const line = (problem.line ?? 0) + 1;
    out.set(line, [...(out.get(line) ?? []), problem]);
  }
  return out;
}

/** The engine's words without its code, its pointer to the reference and how the check found it. */
export function words(problem: EngineProblem): { first: string; rest: string; code: string | null; instead?: string } {
  // A line Fusion refuses: what, then why, in the engine's words; what to write when it names it.
  const refused = refusalOf(problem.message);
  if (refused) {
    const plain = (s: string) => s.replace(/`/g, "");
    const first = tx`${capital(plain(refused.what))} is not in Fusion.`;
    // A reason that only says what to write is said once, as what to write instead.
    const why =
      refused.why && !(refused.instead && /^write `[^`]+` of it$/.test(refused.why))
        ? `${capital(plain(refused.why))}.`
        : "";
    return { first, rest: why, code: "CW100", ...(refused.instead ? { instead: refused.instead } : {}) };
  }
  // A C# script that did not compile: the analyzer's own code (CW104) says what it is.
  const analyzer = /^(?:the script did not compile: )?(CW\d{3}): /.exec(said(problem));
  const plain = said(problem)
    .slice(analyzer?.[0].length ?? 0)
    .replace(/\s*Fix that line and save it again\.?/g, "")
    .replace(/\s*\(found by `frost check`[^)]*\)\.?/g, "")
    .replace(/\s*See `frost reference [^`]+`\.?/g, "")
    .replace(/`/g, "")
    .trim();
  const end = /[.?!](?=\s+[A-Z]|$)/.exec(plain);
  const first = end ? plain.slice(0, end.index + 1) : plain;
  const rest = plain.slice(first.length).trim();
  return { first: first.charAt(0).toUpperCase() + first.slice(1), rest, code: analyzer?.[1] ?? problem.code };
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

class ProblemWidget extends WidgetType {
  constructor(
    readonly problem: EngineProblem,
    readonly fix: CheckFix | null,
    readonly line: number,
    readonly path: string,
  ) {
    super();
  }
  eq(other: ProblemWidget) {
    return other.problem.message === this.problem.message && other.line === this.line;
  }
  toDOM(view: EditorView) {
    const { first, rest, code: shown, instead } = words(this.problem);
    const box = document.createElement("div");
    box.className = own.problem!;
    box.dataset.problem = this.problem.code ?? "";
    box.dataset.severity = this.problem.error ? "error" : "warning";
    box.setAttribute("role", "note");
    box.title = said(this.problem);
    // The kit's icon (`Icon`), drawn here without React: the sprite's mark in the text's colour.
    const icon = document.createElementNS(SVG, "svg");
    const mark = "warn";
    icon.setAttribute("class", `${kit.i} ${kit.small} ${own.icon}`);
    icon.setAttribute("viewBox", "0 0 16 16");
    icon.setAttribute("aria-hidden", "true");
    icon.dataset.icon = mark;
    const use = document.createElementNS(SVG, "use");
    use.setAttribute("href", `#vi-${mark}`);
    icon.appendChild(use);
    const says = document.createElement("div");
    says.className = own.says!;
    const one = document.createElement("div");
    one.className = own.first!;
    one.textContent = first;
    says.appendChild(one);
    if (rest) {
      const two = document.createElement("div");
      two.className = own.rest!;
      two.textContent = rest;
      says.appendChild(two);
    }
    if (instead) {
      const three = document.createElement("div");
      three.className = own.instead!;
      const written = document.createElement("code");
      written.textContent = instead;
      three.append(tx("Write instead:"), " ", written);
      says.appendChild(three);
    }
    const side = document.createElement("div");
    side.className = own.side!;
    if (shown) {
      const code = document.createElement("span");
      code.className = own.code!;
      code.textContent = shown;
      side.appendChild(code);
    }
    if (this.fix) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = own.fix!;
      button.textContent = this.fix.title;
      button.addEventListener("mousedown", (e) => e.preventDefault());
      button.addEventListener("click", () => void applyFixAt(view, this.path, this.line));
      side.appendChild(button);
    }
    // Every problem can be handed to the agent as well as fixed by hand: its file and line, the
    // engine's words and the step go into the message being written; nothing is sent.
    const ask = document.createElement("button");
    ask.type = "button";
    ask.className = own.ask!;
    ask.textContent = tx("Ask the agent");
    ask.title = tx("Put this problem in the message to the agent, with its line and the step");
    ask.addEventListener("mousedown", (e) => e.preventDefault());
    ask.addEventListener(
      "click",
      () => void executeAction("studio.code.askProblem", { path: this.path, line: this.line }),
    );
    side.appendChild(ask);
    box.append(icon, says, side);
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

function build(state: EditorState, path: string): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const lines = problemsOf(path);
  for (const n of [...lines.keys()].sort((a, b) => a - b)) {
    if (n > state.doc.lines) continue;
    for (const problem of lines.get(n)!)
      builder.add(
        state.doc.line(n).to,
        state.doc.line(n).to,
        Decoration.widget({ widget: new ProblemWidget(problem, fixOf(problem), n, path), block: true, side: 2 }),
      );
  }
  return builder.finish();
}

/** The check answered again: its problems are drawn anew. */
const checked = StateEffect.define<null>();

/** The check's problems of `path`'s text, each under its line, with the fix it names. */
export function problemLines(path: string): Extension {
  const lines = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(was, tr) {
      if (tr.effects.some((e) => e.is(checked))) return build(tr.state, path);
      // Moved with the text while it is edited; drawn again from the check when it answers.
      return tr.docChanged ? was.map(tr.changes) : was;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  const follow = ViewPlugin.fromClass(
    class {
      private readonly stop: () => void;
      constructor(readonly view: EditorView) {
        const redraw = () => queueMicrotask(() => view.dispatch({ effects: checked.of(null) }));
        this.stop = useStudio.subscribe((s, was) => {
          if (s.check !== was.check) redraw();
        });
        redraw();
      }
      destroy() {
        this.stop();
      }
    },
  );
  const fixes = quickFixProviders.of((view, from): ContributedIntention[] => {
    const line = view.state.doc.lineAt(from).number;
    return (problemsOf(path).get(line) ?? []).flatMap((problem) => {
      const fix = fixOf(problem);
      return fix
        ? [
            {
              id: `studio.fix.${problem.code ?? "check"}`,
              label: fix.title,
              quickFix: true,
              run: async () => void (await applyFixAt(view, path, line)),
            },
          ]
        : [];
    });
  });
  return [lines, follow, fixes];
}

/** Writes `changes` into the file at `path`: its open editor's text, or the file through the editor's edit. */
async function writeInto(path: string, view: EditorView | null, changes: readonly TextChange[]): Promise<void> {
  if (view) {
    view.dispatch({ changes: [...changes], userEvent: "input.fix" });
    return;
  }
  const text = await call(commands.fsReadText(path));
  const pos = (offset: number) => {
    const before = text.slice(0, offset).split("\n");
    return { line: before.length - 1, col: before.at(-1)!.length };
  };
  const edits = changes.map((c) => ({ range: { start: pos(c.from), end: pos(c.to) }, new_text: c.insert }));
  await call(commands.applyWorkspaceEdit({ files: [{ kind: "edit", path, edits }] }));
}

/** Makes the fix the check names for the problem on `line` (from 1) of the file at `path`, and saves. */
export async function applyFixAt(view: EditorView, path: string, line: number): Promise<boolean> {
  const { project } = useStudio.getState();
  const problem = (problemsOf(path).get(line) ?? []).find((p) => fixOf(p));
  const fix = problem && fixOf(problem);
  if (!problem || !fix || !project) return false;
  const projectView = path === project ? view : (editorsFor(project)[0]?.view ?? null);
  const projectText = projectView
    ? projectView.state.doc.toString()
    : await call(commands.fsReadText(project)).catch(() => null);
  const script = path === project ? null : view.state.doc.toString();
  const { file, changes } = fixChanges(fix, line, { script, project: projectText });
  if (!changes.length) return false;
  if (file === "script") await writeInto(path, view, changes);
  else await writeInto(project, projectView, changes);
  // Saved, so the game takes it and the check is asked again.
  await executeAction("file.save");
  return true;
}
