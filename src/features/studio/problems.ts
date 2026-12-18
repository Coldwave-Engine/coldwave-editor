/**
 * What the engine finds wrong in the game's files (`game.check`), shown in the Problems
 * tool window and in the editor beside every other diagnostic. The files are checked as
 * they are on disk: when the game starts and after any file of the project changes.
 */
import { create } from "zustand";
import { editorsFor, onEditorEvent } from "@/editor/api";
import { setFileDiagnostics } from "@/editor/lsp/diagnostics";
import { call, commands, onIdeEvent, type Diagnostic, type EngineProblem } from "@/platform/ipc";
import { currentEngineSettings } from "@/platform/engineSettings";
import { projectFolder, relativeTo } from "./model";
import { setCheck, useStudio } from "./store";
import { firstNotAfter } from "./notAfter";
import { refusalOf } from "./fusion";

/** The producer the Problems window names. */
export const CHECK_SOURCE = "frost";
const CHECK_DELAY_MS = 150;

/** A check the engine has taken long over: one not answered a glance after it was asked. */
const useChecking = create<{ long: boolean }>(() => ({ long: false }));
/** A check is named only when it lasts longer than this (home.html, w5). */
const NAMED_AFTER_MS = 150;
let naming: ReturnType<typeof setTimeout> | null = null;

function waiting(on: boolean) {
  if (naming !== null) clearTimeout(naming);
  naming = on ? setTimeout(() => useChecking.setState({ long: true }), NAMED_AFTER_MS) : null;
  if (!on) useChecking.setState({ long: false });
}

/** True while a check has been running for longer than a glance: the transport then names it. */
export function useLongCheck(): boolean {
  return useChecking((s) => s.long);
}

/** Files that have problems showing, so a file that is fixed is cleared. */
let shown = new Set<string>();
let asked = 0;

/** The message without the code, file and line it starts with: the editor shows those beside it. */
export function said(problem: EngineProblem): string {
  const start = /^[A-Z]\d+ (?:\S+ line \d+: )?/.exec(problem.message)?.[0] ?? "";
  return start.startsWith(`${problem.code} `) ? problem.message.slice(start.length) : problem.message;
}

/**
 * Where on its line a problem is: the first name its message writes between quotes or
 * backticks that the line has (`facing`, "Playr"), as code frame 1 underlines it; else the line.
 */
export function placeOnLine(problem: EngineProblem, text: string | undefined): { from: number; to: number } | null {
  if (text === undefined) return null;
  // A line Fusion refuses: the code the engine quotes from it, as it is written there.
  const code = refusalOf(problem.message)?.code;
  const at = code ? text.indexOf(code) : -1;
  if (code && at >= 0) return { from: at, to: at + code.length };
  for (const m of said(problem).matchAll(/[`"]([\w./-]+)[`"]/g)) {
    const word = m[1]!;
    const at = firstNotAfter(text, new RegExp(`${word.replace(/[.]/g, "\\.")}(?![\\w])`), /\w/);
    if (at) return { from: at.index, to: at.index + word.length };
  }
  return null;
}

function diagnostic(problem: EngineProblem, lineText?: (line: number) => string | undefined): Diagnostic {
  const line = problem.line ?? 0;
  const on = placeOnLine(problem, lineText?.(line));
  return {
    range: on
      ? { start: { line, col: on.from }, end: { line, col: on.to } }
      : { start: { line, col: 0 }, end: { line: line + 1, col: 0 } },
    severity: problem.error ? "error" : "warning",
    message: said(problem),
    source: CHECK_SOURCE,
    code: problem.code,
  };
}

/** Each file's diagnostics; a problem in no file belongs to the project file. */
export function problemsByFile(
  problems: readonly EngineProblem[],
  project: string,
  lineOf?: (path: string, line: number) => string | undefined,
): Map<string, Diagnostic[]> {
  const out = new Map<string, Diagnostic[]>();
  for (const problem of problems) {
    const path = problem.file ?? project;
    const text = lineOf ? (line: number) => lineOf(path, line) : undefined;
    out.set(path, [...(out.get(path) ?? []), diagnostic(problem, text)]);
  }
  return out;
}

/** A line (from 0) of a file open in the editor, as it is there. */
function openLine(path: string, line: number): string | undefined {
  const doc = editorsFor(path)[0]?.view.state.doc;
  return doc && line < doc.lines ? doc.line(line + 1).text : undefined;
}

function show(files: Map<string, Diagnostic[]>) {
  // Into the editor, which underlines the line, and from there into the Problems window.
  for (const path of shown) if (!files.has(path)) setFileDiagnostics(path, CHECK_SOURCE, []);
  for (const [path, items] of files) setFileDiagnostics(path, CHECK_SOURCE, items);
  shown = new Set(files.keys());
}

/** A game to check: one that runs, or one the engine refused to start (the tool checks its files). */
function checkable(state: { phase: string; project: string | null; problem: string | null }): boolean {
  if (!state.project) return false;
  return state.phase === "ready" || (state.phase === "stopped" && state.problem !== null);
}

/** Asks the engine to check the files. An engine without the check shows nothing. */
export async function checkGame(): Promise<void> {
  const { project } = useStudio.getState();
  if (!checkable(useStudio.getState()) || !project) return;
  const mine = ++asked;
  let check;
  waiting(true);
  try {
    check = await call(commands.engineCheck(currentEngineSettings().frostPath || null));
  } catch {
    return;
  } finally {
    // The newest check asked is the one that is waited for.
    if (mine === asked) waiting(false);
  }
  // A later check, or another project, answers instead.
  if (mine !== asked || useStudio.getState().project !== project) return;
  setCheck(check.problems);
  show(problemsByFile(check.problems, project, openLine));
}

/** The check's problems of a file just opened, underlined on what they name of its lines. */
function placeOpened(path: string) {
  const { check, project } = useStudio.getState();
  if (!project || !check.some((p) => (p.file ?? project) === path)) return;
  show(problemsByFile(check, project, openLine));
}

export function installGameCheck(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const soon = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void checkGame();
    }, CHECK_DELAY_MS);
  };
  const changed = (paths: readonly string[]) => {
    const { project } = useStudio.getState();
    if (!checkable(useStudio.getState()) || !project) return;
    const folder = projectFolder(project);
    if (paths.some((path) => relativeTo(folder, path) !== null)) soon();
  };
  const offEditor = onEditorEvent((e) => {
    if (e.type === "docSaved") changed([e.path]);
    // A file opened after the check answered: its problems are placed on its lines as they read.
    if (e.type === "docOpened") setTimeout(() => placeOpened(e.path));
  });
  const offFiles = onIdeEvent("fsChanged", (e) => changed([...e.created, ...e.modified, ...e.removed]));
  const offGame = useStudio.subscribe((s, prev) => {
    if (s.phase === prev.phase && s.project === prev.project && s.problem === prev.problem) return;
    if (checkable(s)) {
      if (!checkable(prev) || s.phase !== prev.phase || s.project !== prev.project) soon();
    } else {
      asked++;
      if (s.check.length) setCheck([]);
      show(new Map());
    }
  });
  return () => {
    offEditor();
    offFiles();
    offGame();
    if (timer !== null) clearTimeout(timer);
    asked++;
    show(new Map());
  };
}
