/**
 * The files of the change on trial, one by one: how many lines each differs by (the host's
 * count, "+N −M"), and for one opened, the lines themselves, worked out here from the two
 * texts the host gives (the kept one and the one on disk). Who made a change is not known,
 * so no name is on a file. One file can be kept or put back by itself, each one step of the
 * game's undo stack; what Undo would take back now is read from the host.
 */
import { create } from "zustand";
import { keepsSame } from "./settled";
import type { EngineStepNoted, EngineTest, EngineTrialCount, EngineTrialText } from "@/platform/ipc";
import { countsText, keepFiles, nextUndo, putBackFiles, steps, trialCounts, trialText, type NextUndo } from "./door";
import { errorText } from "./model";
import { keepChange, noteDecided, refreshSteps, refreshTrial, useTrial } from "./trial";
import { ownUnrecorded } from "./testRecorded";
import { grouped } from "./time";
import { hunksOf } from "./trialDiff";

/** One line that differs: its number in the text it is in, and which text that is. */
export interface DiffLine {
  line: number;
  sign: "+" | "−";
  text: string;
}

/** Lines as the host counts them: an ending `\r` is not part of a line. */
const linesOf = (text: string | null): string[] => {
  if (!text) return [];
  const lines = text.split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l));
  if (lines.at(-1) === "") lines.pop();
  return lines;
};

/** The most cells of the table two differing stretches are compared in; past it no lines are shown. */
export const MOST_CELLS = 4_000_000;

/**
 * The lines taken out of `before` and put into `after`, in the order they stand: where both
 * happen at one place, those taken out first. As few as can be (the longest run of lines the
 * two share stays), so their number is the host's count. Null when the two differ in more
 * than can be compared at once.
 */
export function diffLines(before: string | null, after: string | null): DiffLine[] | null {
  const a = linesOf(before);
  const b = linesOf(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const n = a.length - head - tail;
  const m = b.length - head - tail;
  if (n * m > MOST_CELLS) return null;
  // shared[i][j]: how many lines a[head+i..] and b[head+j..] share, in order.
  const wide = m + 1;
  const shared = new Uint32Array((n + 1) * wide);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      shared[i * wide + j] =
        a[head + i] === b[head + j]
          ? shared[(i + 1) * wide + j + 1]! + 1
          : Math.max(shared[(i + 1) * wide + j]!, shared[i * wide + j + 1]!);
    }
  }
  const out: DiffLine[] = [];
  let put: DiffLine[] = [];
  const flush = () => {
    out.push(...put);
    put = [];
  };
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[head + i] === b[head + j]) {
      flush();
      i++;
      j++;
    } else if (i < n && (j === m || shared[(i + 1) * wide + j]! >= shared[i * wide + j + 1]!)) {
      out.push({ line: head + i + 1, sign: "−", text: a[head + i]! });
      i++;
    } else {
      put.push({ line: head + j + 1, sign: "+", text: b[head + j]! });
      j++;
    }
  }
  flush();
  return out;
}

/** A file's text on trial as read, or why it could not be. */
export type ReadText = { said: EngineTrialText; lines: DiffLine[] | null } | { problem: string };

interface FilesState {
  /** Each file's counts, by its path; none from a host that does not count. */
  counts: Record<string, EngineTrialCount>;
  /** The files whose lines are shown. */
  open: string[];
  texts: Record<string, ReadText>;
  /**
   * The number of the step on top of the undo stack when this change came on trial: the files
   * decided by themselves in the steps above it are this change's.
   */
  since: number;
  /** The undo stack as the host lists it (`steps()`). */
  noted: EngineStepNoted[];
  /** What Undo would take back now; null: nothing. */
  top: NextUndo | null;
  /**
   * The lines that differ in each text file on trial, read once the counts are: the bar's first
   * changed line of a file, and the mark on a thing's row for a scene file. Null: not known.
   */
  changedLines: Record<string, DiffLine[] | null>;
}

/** A file of the change decided by itself: kept, or put back. */
export interface DecidedFile {
  path: string;
  kind: "kept" | "putBack";
}

const nothing = (): FilesState => ({
  counts: {},
  open: [],
  texts: {},
  since: 0,
  noted: [],
  top: null,
  changedLines: {},
});

export const useTrialFiles = create<FilesState>()(keepsSame(nothing));

/** "+2 −1" for a file on trial; null: not text, or not counted. */
export function countsOf(counts: FilesState["counts"], path: string): string | null {
  const mine = counts[path];
  return mine ? countsText(mine) : null;
}

/**
 * The files decided by themselves in the steps above step `since`, read from the host's list
 * of the undo stack (whoever pressed: the drawer, the bar, or undo and redo by key): a step
 * undone decides nothing, and the newest step about a file is what holds. A file kept or put
 * back, and not on trial now (`on`), is listed, in path order.
 */
export function decidedFiles(
  noted: readonly Pick<EngineStepNoted, "step" | "kind" | "files" | "undone" | "fromTop">[],
  since: number,
  on: readonly string[],
): DecidedFile[] {
  const last = new Map<string, DecidedFile["kind"]>();
  const mine = noted
    .filter((n) => !n.undone && n.step > since && (n.kind === "kept" || n.kind === "putBack"))
    .sort((a, b) => b.fromTop - a.fromTop);
  for (const n of mine) for (const file of n.files) last.set(file, n.kind as DecidedFile["kind"]);
  return [...last]
    .flatMap(([path, kind]) => (on.includes(path) ? [] : [{ path, kind }]))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** What the test says of the run with the change on trial, for the file `path`. */
export type Verdict = { passes: true } | { passes: false; step: string; what: string; by: string };

/**
 * The test's line under a file on trial. A run that passes is said under every file (nothing
 * in it differs). One that differs is said under the file whose script the engine names as
 * the value's last writer, and under no other: which other file moved the run is not known.
 * (The door tells the game's own run first when it fails: told of another, the own one
 * passed.) Null with no test yet, or a run that never was recorded.
 */
export function verdictFor(test: EngineTest | null, path: string, own: string | null): Verdict | null {
  if (!test || ownUnrecorded(test, own)) return null;
  if (test.passed || !test.own) return { passes: true };
  if (test.step === null) return null;
  const by = /last written by (?:script )?(\S+?):(\d+)/.exec(test.said);
  if (!by || (by[1] !== path && !path.endsWith(`/${by[1]}`))) return null;
  return { passes: false, step: grouped(test.step), what: test.line, by: `${by[1]}:${by[2]}` };
}

/**
 * The things whose own lines differ on trial: a thing's lines in its scene file run from the
 * line that writes it to the next thing's. A line put in counts where it stands; lines taken
 * out count for the thing they were taken from. A file whose lines are not known marks nothing.
 */
export function thingsOnTrial(
  things: readonly { id: string; file?: string | null; line?: number | null }[],
  lines: Record<string, DiffLine[] | null | undefined>,
): Set<string> {
  const marked = new Set<string>();
  // Only the files with lines that differ are looked at; with none (no change on trial) the
  // things are not looked at at all. Each thing is put in its file's list in place: a list copied
  // for each thing came to five billion copies for a scene of 100,000 things.
  const placesOf = new Map<string, ReturnType<typeof hunksOf>>();
  for (const [file, diff] of Object.entries(lines)) {
    const places = hunksOf(diff ?? null);
    if (places.length) placesOf.set(file, places);
  }
  if (placesOf.size === 0) return marked;
  const byFile = new Map<string, { id: string; line: number }[]>();
  for (const t of things) {
    const [file, line] = [t.file, t.line];
    if (!file || !line || !placesOf.has(file)) continue;
    const of = byFile.get(file);
    if (of) of.push({ id: t.id, line });
    else byFile.set(file, [{ id: t.id, line }]);
  }
  for (const [file, written] of byFile) {
    const places = placesOf.get(file)!;
    written.sort((a, b) => a.line - b.line);
    written.forEach((thing, i) => {
      const next = written[i + 1]?.line ?? Infinity;
      const mine = places.some((p) =>
        p.added > 0
          ? p.at < next && p.at + p.added > thing.line
          : // Taken out only: the place is the line they stood before, so the thing over that line.
            p.at > thing.line && p.at <= next,
      );
      if (mine) marked.add(thing.id);
    });
  }
  return marked;
}

/** The first line of a file that differs, once its text is read: where "go to it" goes. */
export function firstLine(read: ReadText | undefined): number | null {
  if (!read || "problem" in read) return null;
  return firstChanged(read.lines);
}

/** The first of a file's lines that differ; null while they are not known, or none does. */
export function firstChanged(lines: readonly DiffLine[] | null | undefined): number | null {
  return lines?.[0]?.line ?? null;
}

/** A file's name in the bar: at its first changed line once that is known ("ball.luau:14"). */
export function nameAt(path: string, lines: FilesState["changedLines"]): string {
  const name = path.replace(/^.*\//, "");
  const line = firstChanged(lines[path]);
  return line === null ? name : `${name}:${line}`;
}

let asked = 0;
let topAsked = 0;
let sinceAsked = 0;
const textAsked = new Map<string, symbol>();

async function readCounts(): Promise<void> {
  const mine = ++asked;
  textAsked.clear();
  const listed = await trialCounts().catch(() => [] as EngineTrialCount[]);
  if (mine !== asked) return;
  const counts = Object.fromEntries(listed.map((c) => [c.path, c]));
  const on = new Set(useTrial.getState().changes.map((c) => c.path));
  const open = useTrialFiles.getState().open.filter((path) => on.has(path));
  // A file read before may have changed since: what is open is read again, the rest forgotten.
  useTrialFiles.setState({ counts, open, texts: {} });
  await Promise.all([...open.map(readText), readChangedLines(mine, listed)]);
}

/**
 * The lines that differ in the text files on trial: each file's first changed line for the bar,
 * and, in the scene files that write things, the mark on a thing's row.
 */
/**
 * Which files on trial are read for their lines: those the host counted, only. It counts a text
 * of at most 2 MiB that differs in at most 20,000 lines (trial_text.rs); a picture, a sound, a
 * longer text (a generated 5 MB file) or one differing in more is not counted, so it is never
 * read and the bar names it bare. A counted one whose lines are too many to compare here
 * (`MOST_CELLS`) is bare too.
 */
export function linesToRead(listed: readonly EngineTrialCount[]): EngineTrialCount[] {
  return listed.filter((c) => c.added !== null && c.removed !== null);
}

async function readChangedLines(mine: number, listed: readonly EngineTrialCount[]): Promise<void> {
  const scenes = linesToRead(listed);
  const read = await Promise.all(
    scenes.map(async (c): Promise<[string, DiffLine[] | null]> => {
      try {
        const said = await trialText(c.path);
        return [c.path, said.text ? diffLines(said.before, said.after) : null];
      } catch {
        return [c.path, null];
      }
    }),
  );
  if (mine === asked) useTrialFiles.setState({ changedLines: Object.fromEntries(read) });
}

async function readText(path: string): Promise<void> {
  const mine = Symbol(path);
  textAsked.set(path, mine);
  let read: ReadText;
  try {
    const said = await trialText(path);
    read = { said, lines: said.text ? diffLines(said.before, said.after) : null };
  } catch (e) {
    read = { problem: errorText(e) };
  }
  if (textAsked.get(path) !== mine || !useTrialFiles.getState().open.includes(path)) return;
  useTrialFiles.setState((s) => ({ texts: { ...s.texts, [path]: read } }));
}

/** Shows a file's lines, or folds them away. */
export function toggleFile(path: string) {
  const { open } = useTrialFiles.getState();
  if (open.includes(path)) {
    textAsked.delete(path);
    useTrialFiles.setState({ open: open.filter((p) => p !== path) });
    return;
  }
  useTrialFiles.setState({ open: [...open, path] });
  void readText(path);
}

/** One file is decided by itself: `decide` is the host's command for it, one step that Undo takes back. */
async function decideFile(kind: "kept" | "putBack", path: string): Promise<void> {
  const trial = useTrial.getState();
  if (trial.busy || !trial.changes.some((c) => c.path === path)) return;
  useTrial.setState({ busy: true, problem: null });
  try {
    const done = await (kind === "kept" ? keepFiles([path]) : putBackFiles([path]));
    // The rail takes its mark, and the drawer its decided row, from the decision noted.
    if (done.step > 0)
      noteDecided(
        kind,
        done.files.map((f) => f.path),
      );
  } catch (e) {
    useTrial.setState({ problem: errorText(e) });
  }
  useTrial.setState({ busy: false });
  // A file put back is on disk as it was kept: the running game takes it as it takes any save.
  await refreshTrial();
  await refreshSteps();
  await readTop();
}

/**
 * Keeps one file of the change: it is the game now, and the rest stays on trial; one step
 * that Undo takes back. The last file on trial is the whole change, kept as the whole is.
 */
export function keepFile(path: string): Promise<void> {
  const trial = useTrial.getState();
  if (trial.changes.length === 1 && trial.changes[0]!.path === path) return keepChange();
  return decideFile("kept", path);
}

/**
 * "Not this one" for one file: it is put back as it was kept (a file that was added goes, one
 * removed comes back), and the rest stays on trial; one step that Undo takes back.
 */
export function putBackFile(path: string): Promise<void> {
  return decideFile("putBack", path);
}

async function readTop(): Promise<void> {
  const mine = ++topAsked;
  const [top, noted] = await Promise.all([nextUndo().catch(() => null), steps().catch(() => [])]);
  if (mine === topAsked) useTrialFiles.setState({ top, noted });
}

/** A change newly on trial: the files decided by themselves are counted from the step on top now. */
async function readSince(): Promise<void> {
  const mine = ++sinceAsked;
  const noted = await steps().catch(() => []);
  const since = Math.max(0, ...noted.filter((n) => !n.undone).map((n) => n.step));
  if (mine === sinceAsked) useTrialFiles.setState({ since });
}

/** While a game is open: the counts are read each time the list of what is on trial is. Returns the stop. */
export function watchTrialFiles(): () => void {
  const off = useTrial.subscribe((s, prev) => {
    // The step on top of the stack is read again whenever a step was made or moved.
    if (s.undo !== prev.undo || s.redo !== prev.redo || s.changes !== prev.changes) void readTop();
    if (s.changes === prev.changes) return;
    if (s.changes.length === 0) {
      asked++;
      sinceAsked++;
      textAsked.clear();
      const { top, noted } = useTrialFiles.getState();
      useTrialFiles.setState({ ...nothing(), top, noted });
      return;
    }
    if (prev.changes.length === 0) void readSince();
    void readCounts();
  });
  return () => {
    off();
    asked++;
    topAsked++;
    sinceAsked++;
    textAsked.clear();
    useTrialFiles.setState(nothing());
  };
}
